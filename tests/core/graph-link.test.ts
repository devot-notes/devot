import { it, expect } from 'vitest'
import * as Y from 'yjs'
import { BODY, noteLink } from '../../src/core'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

function setup() {
  const storage = tempSqliteAdapter('devot-graph-link-')
  const { notes } = coreServices(storage)
  async function doc(id: string) {
    const value = new Y.Doc()
    Y.applyUpdate(value, (await notes.open(id)).state)
    return value
  }
  async function insert(id: string, text: string) {
    const value = await doc(id)
    const before = Y.encodeStateVector(value)
    value.getText(BODY).insert(0, text)
    await notes.applyUpdate(id, Y.encodeStateAsUpdate(value, before))
    await notes.flush()
  }
  const read = async (id: string) => (await doc(id)).getText(BODY).toString()
  return { notes, insert, read, storage }
}

it('previews a direct link, commits once, and undoes exactly without disturbing the earlier text', async () => {
  const { notes, insert, read } = setup()
  const a = await notes.create('A'),
    b = await notes.create('[B] *title*')
  await insert(a, 'hello\n')
  const draft = (await notes.reviewGraphLink(a, b))!
  const link = noteLink('[B] *title*', b)
  expect(draft).toMatchObject({ tail: 'hello', addition: '\n' + link })
  expect(await read(a)).toBe('hello\n')
  await notes.appendGraphLink(draft)
  expect(await read(a)).toBe('hello\n\n' + link)
  expect(await notes.reviewGraphLink(a, b)).toBeNull()
  expect((await notes.backlinks(b)).map((n) => n.id)).toEqual([a])
  await expect(notes.appendGraphLink(draft)).rejects.toThrow('E_GRAPH_LINK_CHANGED')
  await notes.undoGraphLink(a, b, draft.version)
  expect(await read(a)).toBe('hello\n')
  expect(await notes.backlinks(b)).toEqual([])
  await expect(notes.undoGraphLink(a, b, draft.version)).rejects.toThrow('E_GRAPH_LINK_CHANGED')
})

it('refuses stale previews, forged Markdown, stale undo and out-of-scope pairs', async () => {
  const { notes, insert, read } = setup()
  const a = await notes.create('A'),
    b = await notes.create('B')
  expect(await notes.reviewGraphLink(a, a)).toBeNull()
  expect(await notes.reviewGraphLink(a, b, [])).toBeNull()
  const first = (await notes.reviewGraphLink(a, b))!
  await expect(notes.appendGraphLink({ ...first, addition: 'other' })).rejects.toThrow(
    'E_GRAPH_LINK_CHANGED',
  )
  await expect(notes.appendGraphLink(first, [])).rejects.toThrow('E_GRAPH_LINK_CHANGED')
  await notes.setTitle(b, 'Changed')
  await notes.flush()
  await expect(notes.appendGraphLink(first)).rejects.toThrow('E_GRAPH_LINK_CHANGED')
  const second = (await notes.reviewGraphLink(a, b))!
  await insert(a, 'prefix')
  await expect(notes.appendGraphLink(second)).rejects.toThrow('E_GRAPH_LINK_CHANGED')
  const current = (await notes.reviewGraphLink(a, b))!
  await notes.appendGraphLink(current)
  await insert(a, 'new ')
  await expect(notes.undoGraphLink(a, b, current.version)).rejects.toThrow('E_GRAPH_LINK_CHANGED')
  expect(await read(a)).toBe('new prefix' + current.addition)
  await notes.trash(a)
  expect(await notes.reviewGraphLink(a, b)).toBeNull()
})

it('does not offer to append inside unclosed blocks, standalone HTML or an extra embedded URI', async () => {
  const { notes, insert } = setup()
  const target = await notes.create('Destination')
  for (const body of [
    '~~~js\nfoo',
    '---\nkey: data',
    '<!doctype html>\n<html></html>',
    '<!-- draft',
  ]) {
    const source = await notes.create('From')
    await insert(source, body)
    expect(await notes.reviewGraphLink(source, target)).toBeNull()
  }
  const odd = await notes.create('See devot://note/' + target)
  const plain = await notes.create('Plain')
  const draft = (await notes.reviewGraphLink(plain, odd))!
  await notes.appendGraphLink(draft)
  expect(await notes.backlinks(target)).toEqual([])
  expect(await notes.backlinks(odd)).toHaveLength(1)
})

it('checks both endpoints in the write transaction even after a successful review', async () => {
  const { storage, notes, read } = setup()
  const a = await notes.create('Source')
  const b = await notes.create('Target')
  const draft = (await notes.reviewGraphLink(a, b))!
  const put = storage.putNote.bind(storage)
  let triggered = false
  storage.putNote = async (record) => {
    if (record.id === a && !triggered) {
      triggered = true
      await notes.trash(b)
    }
    await put(record)
  }
  await expect(notes.appendGraphLink(draft)).rejects.toThrow('E_NOTE_BODY_STALE')
  expect(triggered).toBe(true)
  expect(await read(a)).toBe('')
  expect((await storage.getNote(a))?.bodyMd).toBe('')
})
