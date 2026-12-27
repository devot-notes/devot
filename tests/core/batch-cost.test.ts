// Batch change cost per note: one notebook check per batch; a note not in memory is written back
// as stored (no Yjs document); the search index is untouched unless title or Markdown change.
// Its history stays what writing the note in memory would give.
import { sleep } from '../../src/core/sleep'
import { describe, expect, it } from 'vitest'
import {
  applyBatch,
  BASELINE,
  formatHlc,
  parseSearch,
  resolveSearch,
  type NoteRecord,
  type StorageAdapter,
} from '../../src/core'
import { coreServices } from '../support/core-services'
import {
  openTempSqlite,
  type SqliteAdapter,
  tempSqliteAdapter,
  tempSqlitePath,
} from '../support/sqlite-adapter'

function servicesOn(path: string) {
  const sqlite = openTempSqlite(path)
  const calls = new Map<string, number>()
  let gate: Promise<void> | undefined
  const storage = new Proxy(sqlite, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver) as unknown
      if (typeof value !== 'function' || typeof name !== 'string') return value
      return async (...args: unknown[]) => {
        calls.set(name, (calls.get(name) ?? 0) + 1)
        const wait = name === 'putNote' ? gate : undefined
        if (wait) {
          gate = undefined
          await wait
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  }) as StorageAdapter
  const { notes, books, tags } = coreServices(storage)
  return {
    sqlite,
    notes,
    books,
    services: { notes, tags },
    /** The next note write waits until the function returned is called. */
    holdNextWrite() {
      let release = () => {}
      gate = new Promise((resolve) => (release = resolve))
      return release
    },
    /**
     * Storage calls made since the last time, by name; compaction sweeps (at most hourly) left out.
     */
    calls() {
      for (const sweep of ['lastCompaction', 'listCompactable', 'compactRevisions']) {
        calls.delete(sweep)
      }
      const made = Object.fromEntries(calls)
      calls.clear()
      return made
    },
  }
}

async function library(path: string, count: number) {
  const { notes } = servicesOn(path)
  const ids: string[] = []
  for (let i = 0; i < count; i += 1) {
    const id = await notes.create(`Note ${i}`)
    await notes.setBody(id, `# Note ${i}\n\nSome text in note ${i}.`)
    await notes.release(id)
    ids.push(id)
  }
  return ids
}

describe('a batch change', () => {
  it('moves 100 notes with the notebook checked once and five storage calls a note', async () => {
    const path = tempSqlitePath('devot-batch-cost-')
    const ids = await library(path, 100)
    const s = servicesOn(path)
    const book = await s.books.create('Work', null)
    const before = new Map(
      await Promise.all(ids.map(async (id) => [id, (await s.sqlite.getNote(id))!] as const)),
    )
    s.calls()

    const result = await applyBatch(s.services, ids, { kind: 'book', bookId: book })
    await s.notes.flush()
    expect(result).toEqual({ changed: ids, failed: [] })
    // Per note: the note read, its history checked, a baseline kept (these
    // notes have none yet), its fields written without the body and its event recorded.
    expect(s.calls()).toEqual({
      isLiveBook: 1,
      getNote: 100,
      listRevisions: 100,
      putRevision: 200,
      putNoteMeta: 100,
    })
    for (const id of ids) {
      const stored = (await s.sqlite.getNote(id))!
      const was = before.get(id)!
      expect(stored.bookId).toBe(book)
      expect(stored.bodyMd).toBe(was.bodyMd)
      expect(Buffer.from(stored.ydoc).equals(Buffer.from(was.ydoc))).toBe(true)
      expect(stored.updatedAt).toBeGreaterThanOrEqual(was.updatedAt)
    }
  })

  it('keeps the history writing the note in memory would keep', async () => {
    const path = tempSqlitePath('devot-batch-cost-')
    const [cold, warm] = await library(path, 2)
    const s = servicesOn(path)
    const book = await s.books.create('Work', null)
    await s.notes.open(warm!)
    await applyBatch(s.services, [cold!, warm!], { kind: 'book', bookId: book })
    await applyBatch(s.services, [cold!, warm!], { kind: 'status', status: 'active' })
    await s.notes.flush()
    const history = async (id: string) =>
      (await s.sqlite.listRevisions(id)).map(({ kind, value, length }) => ({ kind, value, length }))
    const expected = [
      { kind: 'status', value: 'active', length: null },
      { kind: 'book', value: book, length: null },
      { kind: 'body', value: BASELINE, length: '# Note 0\n\nSome text in note 0.'.length },
    ]
    expect(await history(cold!)).toEqual(expected)
    expect(await history(warm!)).toEqual(expected)
    // The baseline is the body as it was saved, dated by that save.
    const [baseline] = (await s.sqlite.listRevisions(cold!)).filter((r) => r.kind === 'body')
    expect(baseline?.at).toBeLessThan((await s.sqlite.getNote(cold!))!.updatedAt + 1)
  })

  it('refuses a notebook that is not live before any note changes', async () => {
    const path = tempSqlitePath('devot-batch-cost-')
    const ids = await library(path, 3)
    const s = servicesOn(path)
    await expect(applyBatch(s.services, ids, { kind: 'book', bookId: 'missing' })).rejects.toThrow(
      'E_BOOK_NOT_FOUND',
    )
    expect((await s.sqlite.getNote(ids[0]!))?.bookId).toBeNull()
  })

  it('lets a note opened during its write show the change', async () => {
    const path = tempSqlitePath('devot-batch-cost-')
    const [id] = await library(path, 1)
    const s = servicesOn(path)
    const book = await s.books.create('Work', null)
    const release = s.holdNextWrite()
    const moving = s.notes.writeMeta(id!, { bookId: book })
    const opening = s.notes.open(id!)
    await sleep(20)
    release()
    await Promise.all([moving, opening])
    expect((await s.notes.read(id!)).bookId).toBe(book)
    await s.notes.setStatus(id!, 'active')
    await s.notes.flush()
    expect(await s.sqlite.getNote(id!)).toMatchObject({ bookId: book, status: 'active' })
  })
})

describe('the search index', () => {
  /** Rows the last statements changed, those of triggers (the index) included. */
  const changes = (sqlite: SqliteAdapter) =>
    (sqlite.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

  const record = (fields: Partial<NoteRecord>): NoteRecord => ({
    id: 'note',
    title: 'Launch plan',
    titleHlc: formatHlc({ wall: 1, counter: 0, node: 'test' }),
    bodyMd: 'The relay goes first.',
    ydoc: new Uint8Array([0]),
    bodyVersion: 0,
    bookId: null,
    bookHlc: '',
    status: 'none',
    statusHlc: '',
    pinned: false,
    pinnedHlc: '',
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    deletedHlc: null,
    ...fields,
  })
  const hlc = (wall: number) => formatHlc({ wall, counter: 0, node: 'test' })

  it('is rewritten only when a write changes the title or the Markdown, and stays exact', async () => {
    const sqlite = tempSqliteAdapter('devot-fts-')
    const found = async (query: string) =>
      (
        await sqlite.searchNotes(resolveSearch(parseSearch(query), { books: [], tags: [] })!, 10)
      ).map((n) => n.id)
    await sqlite.putNote(record({}))
    // Each write changes the note's row and moves its sync entry on (schema v19); a text change
    // also takes the old text out of the index and puts the new in (index tables), each based on
    // the body version the one before left.
    let bodyVersion = 1
    const cost = async (fields: Partial<NoteRecord>) => {
      const before = changes(sqlite)
      await sqlite.putNote(record({ ...fields, bodyVersion }))
      bodyVersion += 1
      return changes(sqlite) - before
    }
    expect(await cost({ status: 'active', statusHlc: hlc(2), updatedAt: 2 })).toBe(2)
    expect(await cost({ pinned: true, pinnedHlc: hlc(3), updatedAt: 3 })).toBe(2)
    expect(await cost({ deletedAt: 4, deletedHlc: hlc(4) })).toBe(2)
    expect(await cost({ deletedAt: null, deletedHlc: hlc(5) })).toBe(2)
    expect(await found('relay')).toEqual(['note'])
    expect(await found('launch')).toEqual(['note'])

    expect(await cost({ title: 'Launch day', titleHlc: hlc(6), updatedAt: 6 })).toBeGreaterThan(2)
    expect(await found('plan')).toEqual([])
    expect(await found('title:"launch day"')).toEqual(['note'])
    expect(
      await cost({ title: 'Launch day', titleHlc: hlc(6), bodyMd: 'Snapshot first.' }),
    ).toBeGreaterThan(2)
    expect(await found('relay')).toEqual([])
    expect(await found('snapshot')).toEqual(['note'])
    sqlite.db.exec(`INSERT INTO notes_fts (notes_fts, rank) VALUES ('integrity-check', 1)`)
  })
})

it('avoids history, write and index work when a cold batch already has the requested value', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 100)
  const s = servicesOn(path)
  s.calls()
  expect(await applyBatch(s.services, ids, { kind: 'pinned', pinned: false })).toEqual({
    changed: [],
    failed: [],
  })
  expect(s.calls()).toEqual({ getNote: 100 })
})

it('evaluates rapid inverse requests on a cold note in write order', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 1)
  const s = servicesOn(path)
  const first = applyBatch(s.services, ids, { kind: 'pinned', pinned: true })
  const second = applyBatch(s.services, ids, { kind: 'pinned', pinned: false })
  expect(await first).toEqual({ changed: ids, failed: [] })
  expect(await second).toEqual({ changed: ids, failed: [] })
  expect((await s.sqlite.getNote(ids[0]!))?.pinned).toBe(false)
})

it('does not claim a stale cached status that already changed in a different window', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 1)
  const s = servicesOn(path)
  await s.notes.open(ids[0]!)
  const other = servicesOn(path)
  await other.notes.writeMeta(ids[0]!, { status: 'active' })
  const before = await other.sqlite.getNote(ids[0]!)
  expect(await applyBatch(s.services, ids, { kind: 'status', status: 'active' })).toEqual({
    changed: [],
    failed: [],
  })
  expect(await other.sqlite.getNote(ids[0]!)).toEqual(before)
})

it('respects a newer field when an unchanged cached target has gone stale', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 1)
  const s = servicesOn(path)
  await s.notes.open(ids[0]!)
  const other = servicesOn(path)
  await other.notes.writeMeta(ids[0]!, { status: 'completed' })
  expect(await applyBatch(s.services, ids, { kind: 'status', status: 'none' })).toEqual({
    changed: [],
    failed: [{ id: ids[0], code: 'E_NOTE_BODY_STALE' }],
  })
  expect((await other.sqlite.getNote(ids[0]!))?.status).toBe('completed')
})

it('checks live summaries without reading note bodies before changing tags', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 2)
  const s = servicesOn(path)
  await s.notes.open(ids[0]!)
  const other = servicesOn(path)
  await other.notes.trash(ids[0]!)
  const tagId = await s.services.tags.ensure('review')
  s.calls()
  expect(await applyBatch(s.services, ids, { kind: 'putTag', tagId })).toEqual({
    changed: [ids[1]],
    failed: [{ id: ids[0], code: 'E_NOTE_NOT_FOUND' }],
  })
  expect(s.calls().getNote).toBeUndefined()
  expect(await s.sqlite.getNoteTag(ids[0]!, tagId)).toBeNull()
})

it('keeps a rapid reversal after a tag lookup in invocation order', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 2)
  const s = servicesOn(path)
  const tagId = await s.services.tags.ensure('review')
  const add = applyBatch(s.services, ids, { kind: 'putTag', tagId })
  const remove = applyBatch(s.services, ids, { kind: 'removeTag', tagId })
  expect(await add).toEqual({ changed: ids, failed: [] })
  expect(await remove).toEqual({ changed: ids, failed: [] })
  expect((await s.notes.list()).every((row) => !row.tagIds.includes(tagId))).toBe(true)
})

it('checks a board move against the stored status for every cold and open row', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 4)
  const s = servicesOn(path)
  const other = servicesOn(path)
  await s.notes.open(ids[1]!)
  await other.notes.writeMeta(ids[0]!, { status: 'dropped' })
  await other.notes.writeMeta(ids[1]!, { status: 'active' })
  await other.notes.writeMeta(ids[2]!, { status: 'completed' })
  const expected = Object.fromEntries(ids.map((id) => [id, { status: 'none' as const }]))
  const result = await applyBatch(s.services, ids, {
    kind: 'status',
    status: 'completed',
    expected,
  })
  expect(result.changed).toEqual([ids[3]])
  expect(result.failed.map((row) => row.id)).toEqual(ids.slice(0, 2))
  const rows = await Promise.all(ids.map((id) => s.sqlite.getNote(id)))
  expect(rows.map((row) => row?.status)).toEqual(['dropped', 'active', 'completed', 'completed'])
})

it('rejects incomplete board preconditions up front and releases the next operation', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 2)
  const s = servicesOn(path)
  const invalid = applyBatch(s.services, ids, {
    kind: 'status',
    status: 'active',
    expected: { [ids[0]!]: { status: 'none' } },
  })
  const next = applyBatch(s.services, ids, { kind: 'pinned', pinned: true })
  await expect(invalid).rejects.toThrow('E_BATCH_INVALID')
  expect((await next).changed).toEqual(ids)
  expect((await s.notes.list()).every((row) => row.status === 'none')).toBe(true)
})

it('checks a status clock even when another window changes away and back, leaving unrelated edits alone', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 3)
  const s = servicesOn(path)
  const other = servicesOn(path)
  await s.notes.open(ids[1]!)
  const moved = await applyBatch(s.services, ids, {
    kind: 'status',
    status: 'active',
    expected: Object.fromEntries(ids.map((id) => [id, { status: 'none' as const }])),
  })
  expect(Object.keys(moved.statusHlcs ?? {})).toHaveLength(3)
  for (const id of ids.slice(0, 2)) {
    await other.notes.writeMeta(id, { status: 'dropped' })
    await other.notes.writeMeta(id, { status: 'active' })
  }
  await other.notes.writeMeta(ids[2]!, { pinned: true })
  const restored = await applyBatch(s.services, ids, {
    kind: 'status',
    status: 'none',
    expected: Object.fromEntries(
      ids.map((id) => [id, { status: 'active' as const, statusHlc: moved.statusHlcs![id]!.after }]),
    ),
  })
  expect(restored.changed).toEqual([ids[2]])
  expect(restored.failed.map(({ id }) => id)).toEqual(ids.slice(0, 2))
  expect((await other.sqlite.getNote(ids[2]!))?.pinned).toBe(true)
  for (const id of ids.slice(0, 2)) expect((await other.sqlite.getNote(id))?.status).toBe('active')
})

it.each([false, true])(
  'rechecks an open note after a compare-and-set race and still saves its pending title (status conflict %s)',
  async (conflict) => {
    const path = tempSqlitePath('devot-batch-cost-')
    const ids = await library(path, 1)
    const id = ids[0]!
    const s = servicesOn(path)
    const other = servicesOn(path)
    await s.notes.open(id)
    const moved = await applyBatch(s.services, ids, {
      kind: 'status',
      status: 'active',
      expected: { [id]: { status: 'none' } },
    })
    const put = s.sqlite.putNoteMeta.bind(s.sqlite)
    let raced = false
    s.sqlite.putNoteMeta = async (record) => {
      if (!raced) {
        raced = true
        await other.notes.writeMeta(id, conflict ? { status: 'dropped' } : { pinned: true })
      }
      await put(record)
    }
    await s.notes.setTitle(id, 'A pending title')
    const undo = await applyBatch(s.services, ids, {
      kind: 'status',
      status: 'none',
      expected: { [id]: { status: 'active', statusHlc: moved.statusHlcs![id]!.after } },
    })
    expect(raced).toBe(true)
    await s.notes.flush()
    expect(await s.sqlite.getNote(id)).toMatchObject({
      title: 'A pending title',
      status: conflict ? 'dropped' : 'none',
      pinned: !conflict,
    })
    expect(undo.changed).toEqual(conflict ? [] : ids)
    expect(undo.failed.map(({ id: failed }) => failed)).toEqual(conflict ? ids : [])
  },
)

it('keeps a queued undo out of the preceding body save while another window changes status', async () => {
  const path = tempSqlitePath('devot-batch-cost-')
  const ids = await library(path, 1)
  const id = ids[0]!
  const s = servicesOn(path)
  const other = servicesOn(path)
  await s.notes.open(id)
  const moved = await applyBatch(s.services, ids, {
    kind: 'status',
    status: 'active',
    expected: { [id]: { status: 'none' } },
  })
  const release = s.holdNextWrite()
  await s.notes.setBody(id, 'New text')
  const saving = s.notes.flush()
  await sleep(0)
  const undo = applyBatch(s.services, ids, {
    kind: 'status',
    status: 'none',
    expected: { [id]: { status: 'active', statusHlc: moved.statusHlcs![id]!.after } },
  })
  await sleep(0)
  await other.notes.writeMeta(id, { status: 'dropped' })
  release()
  await saving
  const result = await undo
  expect(await s.sqlite.getNote(id)).toMatchObject({ bodyMd: 'New text', status: 'dropped' })
  expect(result.changed).toEqual([])
  expect(result.failed).toEqual([{ id, code: 'E_BATCH_STATUS_STALE' }])
})
