import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'
import {
  createClock,
  createIdGenerator,
  createNoteService,
  createBookService,
  createTagService,
} from '../../src/core'
import { bodyText } from '../../src/core/notes/body'

import { openTempSqlite, tempSqlitePath } from '../../tests/support/sqlite-adapter'

// Semantic comparison from proof.mjs, never an application storage adapter.
it('replays the shelf edit and compares metadata after a real disposable SQLite reopen and restore', async () => {
  const shelf = process.env['DEVOT_SHELF_CONTROL']
  if (!shelf) throw Error('Set DEVOT_SHELF_CONTROL to the output from proof.mjs')
  /**
   * @typedef {{title: string, bookId: number, pinned: boolean, tags: string[], deletedAt: number}} Note
   * @typedef {{name: string, id: number}} Book
   * @type {{catalog: {notes: Note[], books: Book[]}, update: number[]}}
   */
  const payload = JSON.parse(readFileSync(join(shelf, 'recovery.json'), 'utf8'))
  const { books, notes } = payload.catalog
  const fixture = notes[0]
  if (!fixture) throw Error('Missing saved note')
  expect(fixture.deletedAt).toBeGreaterThan(0)
  expect(fixture.tags).toEqual(['Lunar', 'Cafe\u0301'])
  const path = tempSqlitePath('devot-nsh-shelf-')
  function connect() {
    const storage = openTempSqlite(path)
    const opts = { storage, clock: createClock('synthetic'), newId: createIdGenerator() }
    return {
      storage,
      library: createNoteService({ ...opts, saveDelayMs: 60000 }),
      folders: createBookService(opts),
      tags: createTagService(opts),
    }
  }
  const first = connect()
  const id = await first.library.create('Beacon', await first.folders.create('Fieldwork', null))
  await first.library.open(id)
  const delta = Uint8Array.from(payload.update)
  await first.library.applyUpdate(id, delta)
  await first.library.applyUpdate(id, delta)
  await first.library.flush()
  const lunar = await first.tags.addToNote(id, 'Lunar')
  expect(await first.tags.addToNote(id, 'lunar')).toBe(lunar)
  const cafe = await first.tags.addToNote(id, 'Cafe\u0301')
  const target = await first.folders.create('Research', null)
  await first.library.setTitle(id, 'Orbit')
  await first.library.setBook(id, target)
  await first.folders.rename(target, 'Launch')
  await first.library.setPinned(id, true)
  await first.library.trash(id)
  await first.library.flush()
  first.storage.close()
  const second = connect()
  try {
    expect(await second.library.list()).toHaveLength(0)
    expect((await second.library.listTrash()).map((n) => n.id)).toEqual([id])
    await second.library.restore(id)
    const [back] = await second.library.list()
    expect(back).toMatchObject({
      id,
      title: fixture.title,
      bookId: target,
      pinned: fixture.pinned,
    })
    expect(back?.tagIds.slice().sort()).toEqual([lunar, cafe].sort())
    const folder = (await second.folders.list()).find((b) => b.id === target)
    expect(folder?.name).toBe(books.find((b) => b.id === fixture.bookId)?.name)
    expect(bodyText((await second.library.open(id)).state)).toBe('Atlas \u4e2d\ud83d\ude80')
    expect(await second.library.listTrash()).toHaveLength(0)
    await second.library.flush()
  } finally {
    second.storage.close()
  }
})
