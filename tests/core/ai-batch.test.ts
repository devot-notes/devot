import { expect, it } from 'vitest'
import { createAiService, createClock, createIdGenerator, newWriter } from '../../src/core'
import { coreServices } from '../support/core-services'
import { openTempSqlite, tempSqlitePath } from '../support/sqlite-adapter'

async function setup() {
  const storage = openTempSqlite(tempSqlitePath('devot-batch-'))
  const { notes, books } = coreServices(storage)
  const book = await books.create('Work', null)
  await books.setAiAccess(book, true)
  const writer = newWriter('mcp', 'Test', 'agent')
  const ai = createAiService({
    storage,
    clock: createClock('agent'),
    newId: createIdGenerator(),
    writer: () => writer,
  })
  const ids = await Promise.all(
    ['First', 'Second'].map(async (title) => {
      const id = await notes.create(title, book)
      await notes.setBody(id, '🚢\nDraft')
      return id
    }),
  )
  await notes.flush()
  const edits = ids.map((id) => ({ id, patches: [{ find: 'Draft', replace: 'Ready' }] }))
  return { storage, books, book, ai, writer, edits, a: ids[0]!, b: ids[1]! }
}

it('previews a bounded diff without writing, binds approval to the original actor and undoes once', async () => {
  const { ai, edits, a, writer, book } = await setup()
  const before = await ai.read(a)
  const batch = await ai.previewBatch(edits)
  expect(batch.preview.actor).toEqual(writer)
  expect(batch.preview.items[0]).toMatchObject({
    id: a,
    bookId: book,
    bodyVersion: before.bodyVersion,
  })
  expect(batch.preview.items[0]!.diff).toContainEqual({ kind: 'added', text: 'Ready' })
  expect(await ai.read(a)).toEqual(before)
  edits[0]!.patches[0]!.replace = 'tampered'
  writer.name = 'Changed'
  const pending = batch.approve()
  await expect(batch.approve()).rejects.toThrow('E_AI_BATCH_CLOSED')
  const result = await pending
  expect(result.receipt.actor.name).toBe('Test')
  expect(result.receipt.items[0]).toMatchObject({
    id: a,
    outcome: 'applied',
    before: before.bodyVersion,
    after: before.bodyVersion + 1,
  })
  expect((await ai.read(a)).markdown).toBe('🚢\nReady')
  const undone = await result.undo()
  expect(undone.items.map((row) => row.outcome)).toEqual(['undone', 'undone'])
  expect((await ai.read(a)).markdown).toBe(before.markdown)
  await expect(result.undo()).rejects.toThrow('E_AI_BATCH_CLOSED')
})

it('never writes a stale approval or undoes over a later human edit', async () => {
  const { ai, edits, a, b, storage } = await setup()
  const batch = await ai.previewBatch(edits)
  const { notes } = coreServices(storage)
  await notes.setBody(a, 'Human')
  await notes.flush()
  const result = await batch.approve()
  expect(result.receipt.items.map((row) => row.outcome)).toEqual(['conflict', 'applied'])
  const human = coreServices(storage).notes
  await human.setBody(b, 'Later')
  await human.flush()
  expect((await result.undo()).items.map((row) => row.outcome)).toEqual(['conflict'])
  expect((await ai.read(a)).markdown).toBe('Human')
  expect((await ai.read(b)).markdown).toBe('Later')
})

it('refuses renewed permissions, duplicates, hidden sources and cancelled proposals', async () => {
  const { ai, edits, books, book, a } = await setup()
  await expect(ai.previewBatch([edits[0]!, edits[0]!])).rejects.toThrow('E_AI_BATCH_INVALID')
  const cancelled = await ai.previewBatch(edits)
  cancelled.cancel()
  await expect(cancelled.approve()).rejects.toThrow('E_AI_BATCH_CLOSED')
  const pending = await ai.previewBatch(edits)
  await books.setAiAccess(book, false)
  await expect(ai.previewBatch(edits)).rejects.toThrow('E_NOTE_NOT_FOUND')
  await books.setAiAccess(book, true)
  expect((await pending.approve()).receipt.items.map((row) => row.outcome)).toEqual([
    'denied',
    'denied',
  ])
  expect((await ai.read(a)).markdown).toBe('🚢\nDraft')
})

it('does not merge after a failed compare-and-set and records storage failures without contents', async () => {
  const { ai, storage, edits, a, b } = await setup()
  const pending = await ai.previewBatch(edits)
  const put = storage.putNote.bind(storage)
  let attempts = 0
  storage.putNote = async (note) => {
    if (note.id === a) {
      attempts++
      if (attempts === 1) {
        const current = await storage.getNote(a)
        await put({ ...current!, title: 'Human' })
      }
    }
    if (note.id === b) throw new Error('disk full: secret')
    return put(note)
  }
  const { receipt } = await pending.approve()
  expect(attempts).toBe(1)
  expect(receipt.items.map((row) => row.outcome)).toEqual(['conflict', 'failed'])
  expect(JSON.stringify(receipt)).not.toMatch(/secret|Draft|Ready/)
  expect((await ai.read(a)).markdown).toBe('🚢\nDraft')
  expect((await ai.read(b)).markdown).toBe('🚢\nDraft')
})

it('never mixes two generations of one notebook grant during preview', async () => {
  const { ai, edits, books, book, b, storage } = await setup()
  const read = storage.getNote.bind(storage)
  storage.getNote = async (id, options) => {
    if (id === b) {
      await books.setAiAccess(book, false)
      await books.setAiAccess(book, true)
    }
    return read(id, options)
  }
  await expect(ai.previewBatch(edits)).rejects.toThrow('E_NOTE_NOT_FOUND')
})

it('limits proposals and rejects identical edits without creating agent writes', async () => {
  const { ai, edits, a } = await setup()
  await expect(ai.previewBatch([])).rejects.toThrow('E_AI_BATCH_INVALID')
  await expect(
    ai.previewBatch(Array.from({ length: 51 }, (_, i) => ({ ...edits[0]!, id: String(i) }))),
  ).rejects.toThrow('E_AI_BATCH_INVALID')
  await expect(
    ai.previewBatch([{ id: a, patches: [{ find: 'Draft', replace: 'Draft' }] }]),
  ).rejects.toThrow('E_AI_BATCH_INVALID')
  const before = await ai.read(a)
  await expect(
    ai.previewBatch([
      { id: a, patches: [{ find: 'Draft', replace: 'x'.repeat(1024 * 1024 - 6) }] },
    ]),
  ).rejects.toThrow('E_AI_BATCH_INVALID')
  expect(await ai.read(a)).toEqual(before)
})
