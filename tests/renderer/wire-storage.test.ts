// Notes and Yjs states cross between the core worker and the page framed or coded in the worker, so a save or an
// open costs the UI thread no per-byte work (a long, much-edited note's state is several MiB).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Comlink from 'comlink'
import type { LinkGraph, NoteRecord, RevisionRecord } from '../../src/core'
import { observeWrites } from '../../src/core/observeWrites'
import { fromBase64, toBase64 } from '../../src/core/base64'
import { invoke } from '../../src/renderer/src/ipc'
import { tauriStorage, tauriWire } from '../../src/renderer/src/storage/tauri'
import {
  framedNote,
  fromWire,
  noteFrame,
  toWire,
  type WireNote,
  type WireNoteFrame,
  type WireStorage,
} from '../../src/renderer/src/storage/wire'
import { expectWithinBudget } from '../support/budget'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

vi.mock('../../src/renderer/src/ipc', () => ({
  invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
}))

beforeEach(() => vi.mocked(invoke).mockClear())

it('requests bounded heads without the front matter filter only for warm-up', async () => {
  const storage = fromWire(toWire(observeWrites(tauriStorage, () => {})))
  await storage.getHeads(['one'], 'preview')
  expect(invoke).toHaveBeenLastCalledWith('notes_heads', { ids: ['one'], preview: true })
  await storage.getHeads(['two'])
  expect(invoke).toHaveBeenLastCalledWith('notes_heads', { ids: ['two'], preview: false })
})

describe('graph reads across the storage proxy', () => {
  const graph = {
    notes: [
      { id: 'a', title: 'A \\ \u7b14\u8bb0', bookId: 'work', tagIds: ['blue'], updatedAt: 1 },
      { id: 'b', title: 'B' },
    ],
    links: [['a', 'b']],
    unresolved: [['a', 'missing']],
    notesCapped: true,
    linksCapped: false,
  } satisfies LinkGraph
  const encoded = () => new TextEncoder().encode(JSON.stringify(graph)).buffer

  it('transfers the original graph buffer to the worker without parsing it on the page', async () => {
    const original = encoded()
    const channel = new MessageChannel()
    Comlink.expose(tauriWire, channel.port1)
    const remote = Comlink.wrap<WireStorage>(channel.port2)
    try {
      vi.mocked(invoke).mockResolvedValueOnce(original)
      const storage = fromWire({
        ...tauriWire,
        listLinkGraph: (...args) => remote.listLinkGraph(...args),
      })
      const selection = { ids: ['a'], direction: 'both' } as const
      const result = await storage.listLinkGraph('templates', 20000, selection)
      expect(original.byteLength).toBe(0)
      expect(result).toEqual(graph)
      expect(invoke).toHaveBeenCalledExactlyOnceWith('note_link_graph', {
        excludeBookId: 'templates',
        limit: 20000,
        selection,
        transfer: true,
      })
    } finally {
      remote[Comlink.releaseProxy]()
      channel.port1.close()
      channel.port2.close()
    }
  })

  it('continues to accept object replies from a previous host and in-process adapters', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(graph)
    expect(await tauriStorage.listLinkGraph('templates', 1)).toEqual(graph)
    const storage = fromWire(toWire({ ...tauriStorage, listLinkGraph: async () => graph }))
    expect(await storage.listLinkGraph('templates', 1)).toBe(graph)
  })

  it('surfaces transport failures without retrying a read or logging malformed note data', async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error('E_NOTE_ID_INVALID'))
    await expect(tauriStorage.listLinkGraph('templates', 1)).rejects.toThrow('E_NOTE_ID_INVALID')
    const bad = [
      new ArrayBuffer(0),
      new TextEncoder().encode('{"title":"private note contents"').buffer,
      new TextEncoder().encode('{"notes":[],"links":[["a"]]}').buffer,
      new Uint8Array([255, 254, 253]).buffer,
    ]
    for (const frame of bad) {
      vi.mocked(invoke).mockResolvedValueOnce(frame)
      await expect(tauriStorage.listLinkGraph('templates', 1)).rejects.toThrow(/^E_COMMAND_FAILED$/)
    }
    expect(invoke).toHaveBeenCalledTimes(bad.length + 1)
  })
})

const MIB = 1 << 20

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b))
const fields = ({ ydoc, ...rest }: NoteRecord) => ({
  ...rest,
  ydoc: Buffer.from(ydoc).toString('base64'),
})

/** Not all alike, so nothing compresses. */
const bytes = (length: number) => {
  const out = new Uint8Array(length)
  let s = length + 1
  for (let i = 0; i < length; i += 1) out[i] = (s = (s * 1103515245 + 12345) % 2147483648) >>> 16
  return out
}

type NativeBase64 = { proto: { toBase64?: unknown }; ctor: { fromBase64?: unknown } }
const native = (): NativeBase64 => ({
  proto: Uint8Array.prototype as { toBase64?: unknown },
  ctor: Uint8Array as { fromBase64?: unknown },
})
const hasNativeBase64 = () => {
  const { proto, ctor } = native()
  return typeof proto.toBase64 === 'function' && typeof ctor.fromBase64 === 'function'
}
function withoutNativeBase64(run: () => void): void {
  const { proto, ctor } = native()
  const saved = { toBase64: proto.toBase64, fromBase64: ctor.fromBase64 }
  delete proto.toBase64
  delete ctor.fromBase64
  try {
    run()
  } finally {
    if (saved.toBase64) proto.toBase64 = saved.toBase64
    if (saved.fromBase64) ctor.fromBase64 = saved.fromBase64
  }
}

const note = (overrides: Partial<NoteRecord> = {}): NoteRecord => ({
  id: '0192a6f0-0000-7000-8000-000000000001',
  title: 'Plan',
  titleHlc: '0000000000001-0000-test',
  bodyMd: 'See [the other](devot://note/0192a6f0-0000-7000-8000-000000000002)',
  ydoc: bytes(300),
  bodyVersion: 0,
  bookId: null,
  bookHlc: '',
  status: 'none',
  statusHlc: '',
  pinned: false,
  pinnedHlc: '',
  datesHlc: '',
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  deletedHlc: null,
  ...overrides,
})

describe('base64 for Yjs states', () => {
  const sizes = [0, 1, 2, 3, 4, 0x8000, 0x8001, MIB + 1]

  it('codes any bytes as the Tauri commands read them', () => {
    for (const size of sizes) {
      const data = bytes(size)
      const text = toBase64(data)
      expect(text).toBe(Buffer.from(data).toString('base64'))
      expect(same(fromBase64(text), data)).toBe(true)
    }
  })

  it('codes a 1 MiB state in the worker in well under a frame', (context) => {
    // Engines before V8 14 (Node 24) have no coder of their own; the next
    // test times the fallback they run instead.
    if (!hasNativeBase64()) context.skip('engine has no base64 of its own')
    const data = bytes(MIB)
    const start = performance.now()
    for (let i = 0; i < 10; i += 1) fromBase64(toBase64(data))
    // Ten saves and opens; the byte loop this replaced took about 11 ms for one.
    expectWithinBudget(context, performance.now() - start, 40)
  })

  it('codes a 1 MiB state quickly without the engine’s own base64', (context) => {
    const data = bytes(MIB)
    withoutNativeBase64(() => {
      const start = performance.now()
      for (let i = 0; i < 10; i += 1) fromBase64(toBase64(data))
      // Ten saves and opens: about 35 ms on Node 24; the spread-and-btoa
      // loop the fallback replaced took about 250 ms.
      expectWithinBudget(context, performance.now() - start, 120)
    })
  })

  it('codes the same without the engine’s own base64', () => {
    withoutNativeBase64(() => {
      for (const size of sizes) {
        const data = bytes(size)
        const text = toBase64(data)
        expect(text).toBe(Buffer.from(data).toString('base64'))
        expect(same(fromBase64(text), data)).toBe(true)
      }
    })
  })
})

describe('the worker’s side', () => {
  function stores() {
    const sqlite = tempSqliteAdapter('devot-wire-')
    const wire = toWire(sqlite)
    const puts: WireNoteFrame[] = []
    const watched: WireStorage = {
      ...wire,
      async putNote(framed) {
        // Read before storage takes it: the frame is the note as it crossed.
        puts.push({ ...framed, frame: framed.frame.slice(0) })
        await wire.putNote(framed)
      },
    }
    return { sqlite, puts, storage: fromWire(watched) }
  }

  it('carries a link check in the write frame without persisting it', async () => {
    const { storage, puts } = stores()
    const source = note({ bodyMd: 'Original' })
    const target = note({ id: '0192a6f0-0000-7000-8000-000000000002', bodyMd: 'Target' })
    const linkReview = {
      targetId: target.id,
      targetTitle: target.title,
      targetBookId: null,
      targetVersion: 1,
    }
    const reviewed = { ...note(), bodyVersion: 1, linkReview }
    await storage.putNote(source)
    await expect(storage.putNote(reviewed)).rejects.toThrow('E_NOTE_BODY_STALE')
    expect(framedNote(puts[1]!.frame).note).toMatchObject({ linkReview })
    expect((await storage.getNote(source.id))?.bodyMd).toBe('Original')
    await storage.putNote(target)
    await storage.putNote(reviewed)
    const saved = await storage.getNote(source.id)
    expect(saved).not.toHaveProperty('linkReview')
    expect(saved?.bodyVersion).toBe(2)
  })

  it('frames notes, finds the links and checks the limits before anything crosses', async () => {
    const { sqlite, puts, storage } = stores()
    const record = note({ ydoc: bytes(MIB), bodyMd: `${note().bodyMd} \u00e9\u{1f600}` })
    await storage.putNote(record)
    expect(puts).toHaveLength(1)
    expect(puts[0]).toMatchObject({ id: record.id, updatedAt: 1, withRows: false })
    const crossed = framedNote(puts[0]!.frame)
    // Vitest also compares Object.entries for every byte of a typed array.
    const { ydoc, ...actualFields } = crossed.note
    const { ydoc: expectedYdoc, ...expectedFields } = record
    expect(actualFields).toStrictEqual(expectedFields)
    expect(ydoc).toBeInstanceOf(Uint8Array)
    expect(ydoc.constructor).toBe(Uint8Array)
    expect(same(ydoc, expectedYdoc)).toBe(true)
    expect(crossed.links).toEqual(['0192a6f0-0000-7000-8000-000000000002'])
    const stored = fields({ ...record, bodyVersion: 1 })
    expect(fields((await sqlite.getNote(record.id))!)).toEqual(stored)
    expect(fields((await storage.getNote(record.id))!)).toEqual(stored)

    await expect(storage.putNote(note({ title: 'Two\nlines' }))).rejects.toThrow(
      'E_NOTE_TITLE_INVALID',
    )
    expect(puts).toHaveLength(1)

    const { bodyMd: _, ydoc: __, ...meta } = { ...record, bodyVersion: 1 }
    await storage.putNoteMeta({ ...meta, title: 'Renamed', titleHlc: '0000000000002-0000-test' })
    expect(puts).toHaveLength(1)
    expect(fields((await sqlite.getNote(record.id))!)).toEqual({
      ...stored,
      title: 'Renamed',
      titleHlc: '0000000000002-0000-test',
      bodyVersion: 2,
    })
    await expect(storage.putNoteMeta({ ...meta, title: 'Two\nlines' })).rejects.toThrow(
      'E_NOTE_TITLE_INVALID',
    )

    const revision: RevisionRecord = {
      id: 'r1',
      noteId: record.id,
      kind: 'body',
      at: 5,
      ydoc: bytes(1000),
      length: 4,
      value: null,
      words: null,
    }
    await storage.putRevision(revision)
    expect(await storage.getRevision('r1')).toEqual(revision)
    await storage.putRevision({ ...revision, id: 'r2', kind: 'title', ydoc: null, length: null })
    expect((await storage.getRevision('r2'))?.ydoc).toBeNull()
  })
})

describe('the page’s side', () => {
  it('keeps external write preconditions across binary and JSON commands', async () => {
    const id = '0192a6f0-0000-7000-8000-000000000002'
    const hlc = '0000000000000001-0000-test'
    const grant = { id, aiAccessHlc: hlc, deletedHlc: null }
    const aiScope = { source: grant, target: grant, insert: false }
    const record = { ...note({ bookId: id, bookHlc: hlc, titleHlc: hlc }), aiScope }
    await tauriStorage.putNote(record)
    const frame = vi.mocked(invoke).mock.calls[0]![1] as ArrayBuffer
    expect(framedNote(frame).note).toMatchObject({ aiScope })
    const { bodyMd: _, ydoc: __, ...meta } = record
    await tauriStorage.putNoteMeta(meta)
    expect(invoke).toHaveBeenLastCalledWith('note_put_meta', { note: meta, writes: null })
    const link = { noteId: record.id, tagId: id, hlc, present: true, aiScope }
    await tauriStorage.putNoteTag(link)
    expect(invoke).toHaveBeenLastCalledWith('note_tag_put', { link })
    const data = new Uint8Array([1, 2, 3])
    await tauriStorage.putFile({ id, noteId: record.id, name: 'a.png', aiScope }, data)
    expect(invoke).toHaveBeenLastCalledWith('file_put', data, {
      headers: expect.objectContaining({ 'x-devot-ai-scope': JSON.stringify(aiScope) }),
    })
  })

  it('hands notes and states to the commands as they came, without reading them', async () => {
    const frame = noteFrame(note({ ydoc: bytes(MIB) }), ['x'])
    await tauriWire.putNote({ id: note().id, updatedAt: 1, withRows: false, frame })
    expect(invoke).toHaveBeenCalledWith('note_put', frame)
    expect(vi.mocked(invoke).mock.calls[0]?.[1]).toBe(frame)
    // The agent_writes rows go beside the fields, as note_put_meta takes them.
    const row = {
      writeId: 'AAAAAAAAAAA',
      kind: 'mcp' as const,
      name: 'Codex',
      at: 1,
      created: false,
    }
    const { bodyMd: _, ydoc: __, ...meta } = note()
    await tauriWire.putNoteMeta(meta)
    expect(invoke).toHaveBeenLastCalledWith('note_put_meta', { note: meta, writes: null })
    await tauriWire.putNoteMeta({ ...meta, agentWrites: [row] })
    expect(invoke).toHaveBeenLastCalledWith('note_put_meta', { note: meta, writes: [row] })

    const record: WireNote = { ...note(), ydoc: toBase64(bytes(MIB)) }
    vi.mocked(invoke).mockResolvedValueOnce(record)
    expect(await tauriWire.getNote(record.id)).toBe(record)
    expect(invoke).toHaveBeenLastCalledWith('note_get', { id: record.id, trashed: false })
  })

  it('reads list rows’ bodies for many notes in one call', async () => {
    const bodies = [{ id: 'a', title: 'A', bodyMd: 'text' }]
    vi.mocked(invoke).mockResolvedValueOnce(bodies)
    expect(await tauriStorage.getBodies(['a', 'b'])).toEqual(bodies)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenLastCalledWith('notes_bodies', { ids: ['a', 'b'] })
  })

  it('sends a list page to the Rust command, and list rows by ID in one call', async () => {
    vi.mocked(invoke).mockResolvedValue([])
    await tauriStorage.listNotes()
    expect(invoke).toHaveBeenLastCalledWith('notes_list', { excludeBookId: null, limit: null })
    await tauriStorage.listNotes({ excludeBookId: 'b', limit: 21 })
    expect(invoke).toHaveBeenLastCalledWith('notes_list', { excludeBookId: 'b', limit: 21 })
    await tauriStorage.getSummaries(['a', 'b'])
    expect(invoke).toHaveBeenLastCalledWith('notes_summaries', { ids: ['a', 'b'] })
  })

  it('sends the asked search limit to the Rust command', async () => {
    const query = { text: [], sets: [], pinned: false }
    vi.mocked(invoke).mockResolvedValueOnce([])
    await tauriStorage.getTaskRows(['a'], 'todo', 201)
    expect(invoke).toHaveBeenLastCalledWith('notes_tasks', {
      ids: ['a'],
      filter: 'todo',
      limit: 201,
    })
    await tauriStorage.getTaskRows(['a'], 'done', 201, 'ship')
    expect(invoke).toHaveBeenLastCalledWith('notes_tasks', {
      ids: ['a'],
      filter: 'done',
      limit: 201,
      term: 'ship',
    })
    await tauriStorage.searchNotes(query, 201)
    expect(invoke).toHaveBeenLastCalledWith('notes_search', { query, limit: 201 })
    await tauriStorage.searchNotes(query, 201, 201)
    expect(invoke).toHaveBeenLastCalledWith('notes_search', { query, limit: 201, offset: 201 })
  })

  it('costs the UI thread no work for each byte of a 4 MiB state', async (context) => {
    const record: WireNote = { ...note(), ydoc: toBase64(bytes(4 * MIB)) }
    const framed = { id: record.id, updatedAt: 1, withRows: false, frame: new ArrayBuffer(4 * MIB) }
    vi.mocked(invoke).mockResolvedValue(record)
    const start = performance.now()
    for (let i = 0; i < 50; i += 1) {
      await tauriWire.putNote(framed)
      await tauriWire.getNote(record.id)
    }
    expectWithinBudget(context, performance.now() - start, 5)
  })
})
