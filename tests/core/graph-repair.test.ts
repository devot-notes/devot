import { expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { BODY, createTemplateService, noteLink, noteUri } from '../../src/core'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const missing = '019a0000-0000-7000-8000-000000000004'
const uri = noteUri(missing)
const broken = noteLink('Old label', missing)
const changed = 'E_GRAPH_LINK_CHANGED'

function setup() {
  const storage = tempSqliteAdapter('devot-graph-repair-')
  const services = coreServices(storage)
  const { notes } = services
  const templates = createTemplateService({ ...services, storage })
  async function doc(id: string) {
    const value = new Y.Doc()
    Y.applyUpdate(value, (await notes.open(id)).state)
    return value
  }
  async function insert(id: string, text: string, flush = true) {
    const value = await doc(id)
    const before = Y.encodeStateVector(value)
    value.getText(BODY).insert(0, text)
    await notes.applyUpdate(id, Y.encodeStateAsUpdate(value, before))
    if (flush) await notes.flush()
  }
  const read = async (id: string) => (await doc(id)).getText(BODY).toString()
  const make = async (body = broken, book: string | null = null) => {
    const id = await notes.create('Source', book)
    await insert(id, body)
    return id
  }
  return { ...services, templates, storage, read, make, insert, doc }
}

it('repairs only the reviewed inline destination and undoes precisely, including in a replica', async () => {
  const { notes, storage, make, read, doc } = setup()
  const prefix = '\u{1f30d} See '
  const label = 'A \\[label\\]'
  const first = '[' + label + ']( <' + uri + '#part-2> "caption")'
  const suffix = ' here.\n\n' + broken
  const original = prefix + first + suffix
  const id = await make(original)
  const to = await notes.create('New target')
  const review = (await notes.missingLinkSource(id, missing))!
  expect(review).toMatchObject({
    noteId: id,
    targetId: missing,
    at: original.indexOf(uri),
    label: 'A [label]',
    before: prefix,
    after: ' here.',
  })
  const replica = await doc(id)
  expect(await read(id)).toBe(original)
  const put = storage.putNote.bind(storage)
  let guard: unknown
  storage.putNote = async (record) => {
    guard = record.linkReview
    await put(record)
  }
  const delta = await notes.repairGraphLink(review, to)
  Y.applyUpdate(replica, delta)
  const edited = original.replace(uri, noteUri(to))
  expect(await read(id)).toBe(edited)
  expect((await storage.getNote(id))?.bodyMd).toBe(edited)
  expect(replica.getText(BODY).toString()).toBe(edited)
  expect(guard).toEqual({
    targetId: to,
    targetVersion: (await storage.getNote(to))?.bodyVersion,
    targetTitle: 'New target',
    targetBookId: null,
    missingId: missing,
  })
  expect((await notes.backlinks(to)).map((n) => n.id)).toEqual([id])
  expect((await notes.missingLinkSource(id, missing))?.at).toBe(edited.lastIndexOf(uri))
  await expect(notes.repairGraphLink(review, to)).rejects.toThrow(changed)
  await expect(notes.undoGraphRepair({ ...review, at: 0 }, to)).rejects.toThrow(changed)
  await expect(notes.undoGraphRepair(review, id)).rejects.toThrow(changed)
  Y.applyUpdate(replica, await notes.undoGraphRepair(review, to))
  expect(replica.getText(BODY).toString()).toBe(original)
  expect(await read(id)).toBe(original)
  expect(await notes.backlinks(to)).toEqual([])
  await expect(notes.undoGraphRepair(review, to)).rejects.toThrow(changed)
})

it('skips text, metadata, code, embeds, reference definitions, unrelated URLs and titles', async () => {
  const { notes, make, read } = setup()
  const prefix = [
    '---\nexample: "' + broken + '"\n---',
    uri,
    '<' + uri + '>',
    '~~~md\n' + broken + '\n~~~',
    '`' + broken + '`',
    '    ' + broken,
    '$$\n' + broken + '\n$$',
    '<!--\n' + broken + '\n-->',
    '!' + broken,
    '\\' + broken,
    '[ref][id]\n\n[id]: ' + uri,
    '[Other](https://example.test/' + uri + ')',
    '[Other](https://example.test "' + uri + '")',
    '[More](' + uri + '0)',
    '[Child](' + uri + '/child)',
  ].join('\n\n')
  const id = await make(prefix)
  expect(await notes.missingLinkSource(id, missing)).toBeNull()
  expect(
    await notes.missingLinkSource(await make('<!doctype html>\n' + broken), missing),
  ).toBeNull()
  const body = prefix + '\n\n[Actual](' + uri + '?view=work#target)'
  const source = await make(body)
  const target = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(source, missing))!
  expect(review.at).toBe(body.lastIndexOf(uri))
  await notes.repairGraphLink(review, target)
  expect(await read(source)).toBe(prefix + '\n\n[Actual](' + noteUri(target) + '?view=work#target)')
})

it('rejects live targets even outside the workspace, and stale or ineligible replacements', async () => {
  const { notes, books, templates, make, insert, read } = setup()
  const inside = await books.create('Inside', null)
  const outside = await books.create('Outside', null)
  const gone = await notes.create('Gone', outside)
  const outsideNote = await notes.create('Another', outside)
  const target = await notes.create('New', inside)
  const template = await templates.create('Template')
  const original = noteLink('Label', gone)
  const id = await make(original, inside)
  expect(await notes.missingLinkSource(id, gone, [inside])).toBeNull()
  expect(
    await notes.missingLinkSource(await make(noteLink('Template', template)), template),
  ).toBeNull()
  await insert(template, broken)
  expect(await notes.missingLinkSource(template, missing)).toBeNull()
  await notes.trash(gone)
  expect(await notes.missingLinkSource(id, gone, [outside])).toBeNull()
  expect(await notes.missingLinkSource(id, gone, [])).toBeNull()
  const review = (await notes.missingLinkSource(id, gone, [inside]))!
  expect(review.bookId).toBe(inside)
  for (const refused of [id, gone, missing, outsideNote, template]) {
    await expect(notes.repairGraphLink(review, refused, [inside])).rejects.toThrow(changed)
  }
  await expect(notes.repairGraphLink(review, target, [outside])).rejects.toThrow(changed)
  await notes.restore(gone)
  await expect(notes.repairGraphLink(review, target, [inside])).rejects.toThrow(changed)
  expect(await read(id)).toBe(original)
  await notes.trash(gone)
  await notes.repairGraphLink(review, target, [inside])
  expect(await read(id)).toBe(noteLink('Label', target))
})

it('rejects forged previews, changed sources and stale undo without losing newer text', async () => {
  const { notes, make, insert, read } = setup()
  const id = await make()
  const to = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  for (const forged of [
    { label: 'other' },
    { before: 'text' },
    { after: 'text' },
    { bookId: to },
    { at: 0 },
    { bodyVersion: 0 },
  ]) {
    await expect(notes.repairGraphLink({ ...review, ...forged }, to)).rejects.toThrow(changed)
  }
  await insert(id, 'edit ')
  await expect(notes.repairGraphLink(review, to)).rejects.toThrow(changed)
  const next = (await notes.missingLinkSource(id, missing))!
  await notes.repairGraphLink(next, to)
  await insert(id, 'later ')
  await expect(notes.undoGraphRepair(next, to)).rejects.toThrow(changed)
  expect(await read(id)).toBe('later edit ' + noteLink('Old label', to))
})

it('keeps a failed transaction out of the live document, backlinks and undo', async () => {
  const { notes, storage, make, read } = setup()
  const id = await make()
  const target = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  const put = storage.putNote.bind(storage)
  storage.putNote = async (record) => {
    if (record.id === id && record.linkReview) await notes.trash(target)
    await put(record)
  }
  await expect(notes.repairGraphLink(review, target)).rejects.toThrow(changed)
  await expect(notes.undoGraphRepair(review, target)).rejects.toThrow(changed)
  expect(await read(id)).toBe(broken)
  expect((await storage.getNote(id))?.bodyMd).toBe(broken)
  expect(notes.pendingSaves()).toBe(0)
})

it('uses the actual destination even when the label and tooltip repeat the same URL', async () => {
  const { notes, make, read } = setup()
  const prefix = '[**' + uri + '**](\n  '
  const suffix = ' "' + uri + '")'
  const id = await make(prefix + uri + suffix)
  const target = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  expect(review.at).toBe(prefix.length)
  await notes.repairGraphLink(review, target)
  expect(await read(id)).toBe(prefix + noteUri(target) + suffix)
})

it('rejects uncommitted editor changes without flushing or reverting them', async () => {
  const { notes, storage, make, read, insert } = setup()
  const id = await make()
  const target = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  await insert(id, 'draft ', false)
  expect(await notes.missingLinkSource(id, missing)).toBeNull()
  await expect(notes.repairGraphLink(review, target)).rejects.toThrow(changed)
  expect((await storage.getNote(id))?.bodyMd).toBe(broken)
  expect(await read(id)).toBe('draft ' + broken)
  await notes.flush()
  expect((await storage.getNote(id))?.bodyMd).toBe('draft ' + broken)
})

it('commits only once for racing repairs and keeps one undo available after storage failure', async () => {
  const { notes, storage, make, read } = setup()
  const id = await make()
  const target = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  const outcomes = await Promise.allSettled([
    notes.repairGraphLink(review, target),
    notes.repairGraphLink(review, target),
  ])
  expect(outcomes.filter((t) => t.status === 'fulfilled')).toHaveLength(1)
  expect(outcomes.find((t) => t.status === 'rejected')?.reason.message).toBe(changed)
  const put = storage.putNote
  storage.putNote = async () => {
    throw new Error('Failed write')
  }
  await expect(notes.undoGraphRepair(review, target)).rejects.toThrow(changed)
  storage.putNote = put
  expect(await read(id)).toBe(noteLink('Old label', target))
  await notes.undoGraphRepair(review, target)
  expect(await read(id)).toBe(broken)
})

it('normalizes failed revalidation without disclosing storage errors or losing undo', async () => {
  const { notes, storage, make, read } = setup()
  const id = await make()
  const target = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  const summaries = storage.getSummaries
  const fail = async (): Promise<never> => {
    throw new Error('Unavailable store')
  }
  storage.getSummaries = fail
  await expect(notes.repairGraphLink(review, target)).rejects.toThrow(changed)
  storage.getSummaries = summaries
  expect(await read(id)).toBe(broken)
  await notes.repairGraphLink(review, target)
  storage.getSummaries = fail
  await expect(notes.undoGraphRepair(review, target)).rejects.toThrow(changed)
  storage.getSummaries = summaries
  await notes.undoGraphRepair(review, target)
  expect(await read(id)).toBe(broken)
})

it('only parses matching pieces of long notes and keeps global offsets past code fences', async () => {
  const { notes, make, read } = setup()
  const body =
    'A single paragraph about a summer storm.\n\n'.repeat(4000) +
    '~~~md\n\n' +
    broken +
    '\n\n~~~\n\n' +
    'one paragraph\n\n'.repeat(1500) +
    '\n---\n' +
    broken +
    '\n---'
  const id = await make(body)
  const target = await notes.create('Replacement')
  const parse = vi.spyOn(await import('../../src/core/frontMatter'), 'parseMarkdown')
  try {
    const review = (await notes.missingLinkSource(id, missing))!
    const at = body.lastIndexOf(uri)
    expect(review.at).toBe(at)
    await notes.repairGraphLink(review, target)
    expect(await read(id)).toBe(body.slice(0, at) + noteUri(target) + body.slice(at + uri.length))
    expect(parse.mock.calls.length).toBeGreaterThan(0)
    expect(parse.mock.calls.every(([text]) => text.length < 16_000 && text.includes(uri))).toBe(
      true,
    )
  } finally {
    parse.mockRestore()
  }
})

it('honors reference definitions across pieces and a leading byte order mark', async () => {
  const { notes, make, read } = setup()
  const text =
    '[inner]: https://example.test\n\n' +
    'more text\n\n'.repeat(2_000) +
    '[outer [inner]](' +
    uri +
    ')'
  expect(await notes.missingLinkSource(await make(text), missing)).toBeNull()
  const original = '\uFEFF' + broken
  const id = await make(original)
  const to = await notes.create('Replacement')
  const review = (await notes.missingLinkSource(id, missing))!
  expect(review.at).toBe(original.indexOf(uri))
  await notes.repairGraphLink(review, to)
  expect(await read(id)).toBe(original.replace(uri, noteUri(to)))
})

it('refuses to redirect a destination restored just before the database write', async () => {
  const { notes, storage, make, read } = setup()
  const gone = await notes.create('Original')
  const target = await notes.create('Replacement')
  const original = noteLink('Original', gone)
  const id = await make(original)
  await notes.trash(gone)
  const review = (await notes.missingLinkSource(id, gone))!
  const put = storage.putNote.bind(storage)
  storage.putNote = async (record) => {
    if (record.id === id && record.linkReview) await notes.restore(gone)
    await put(record)
  }
  await expect(notes.repairGraphLink(review, target)).rejects.toThrow(changed)
  expect((await storage.getNote(gone))?.deletedAt).toBeNull()
  expect((await storage.getNote(id))?.bodyMd).toBe(original)
  expect(await read(id)).toBe(original)
  expect(await notes.backlinks(target)).toEqual([])
})

it('keeps a separate guarded undo for each source in a repair batch', async () => {
  const { notes, make, read } = setup()
  const to = await notes.create('Target')
  const a = await make()
  const b = await make()
  const first = (await notes.missingLinkSource(a, missing))!
  const second = (await notes.missingLinkSource(b, missing))!
  await notes.repairGraphLink(first, to)
  await notes.repairGraphLink(second, to)
  await notes.undoGraphRepair(first, to)
  expect(await read(a)).toBe(broken)
  expect(await read(b)).toContain(noteUri(to))
  await notes.undoGraphRepair(second, to)
  expect(await read(b)).toBe(broken)
})
