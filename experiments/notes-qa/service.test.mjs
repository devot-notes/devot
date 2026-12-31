import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { createClock, createIdGenerator, createNoteService } from '../../src/core'
import { bodyText } from '../../src/core/notes/body'
import { noteLinks } from '../../src/core/links'
import { lineFeeds } from '../../src/core/text'
import { openTempSqlite, tempSqlitePath } from '../../tests/support/sqlite-adapter'

const find = Boolean(process.env['DEVOT_FIND_CONTROL'])
it.each(find ? ['find', 'format', 'attachment'] : ['table'])(
  'applies the %s delta twice to a real NoteService, then reopens disposable SQLite',
  async (operation) => {
    const format = operation === 'format'
    const attachment = operation === 'attachment'
    const fileId = '01940000-0000-7000-8000-000000000011'
    const dir = process.env[find ? 'DEVOT_FIND_CONTROL' : 'DEVOT_TABLE_CONTROL']
    if (!dir) throw Error('Set DEVOT_FIND_CONTROL or DEVOT_TABLE_CONTROL to one replayed fixture')
    const title = find ? 'Synthetic find' : 'Synthetic table'
    const original = readFileSync(join(dir, 'original.md'), 'utf8')
    const imported = readFileSync(join(dir, 'import-crlf.md'), 'utf8')
    /** @param {string} s */
    const digest = (s) => createHash('sha256').update(s).digest('hex')
    expect(digest(imported)).toBe(
      find
        ? 'aa7e7dd27dc746f427e74bc949d0b69e0edf8e3be8cdca1fe39be751b3101768'
        : '2e9ff64e588f746ea20774db4389a7d3fd108d3a573faf945bf6209c06af3a69',
    )
    expect(lineFeeds(imported)).toBe(original)
    const update = new Uint8Array(
      readFileSync(
        join(
          dir,
          attachment ? 'chart-update.bin' : format ? 'format-update.bin' : 'synthetic-update.bin',
        ),
      ),
    )
    const id = '01940000-0000-7000-8000-000000000001'
    const path = tempSqlitePath('devot-nsh-qa-')
    const storage = openTempSqlite(path)
    /** @param {typeof storage} store */
    const service = (store) =>
      createNoteService({
        storage: store,
        clock: createClock('synthetic'),
        newId: createIdGenerator(),
        saveDelayMs: 60000,
      })
    const notes = service(storage)
    await notes.seed(id, title, null, imported, true)
    await notes.open(id)
    const image = attachment ? readFileSync(join(dir, 'chart-export.png')) : null
    if (image) {
      await storage.putFile({ id: fileId, noteId: id, name: 'Weekly.png' }, image)
    }
    await notes.applyUpdate(id, update)
    await notes.applyUpdate(id, update)
    await notes.flush()
    storage.close()
    const reopened = openTempSqlite(path)
    const copy = await service(reopened).open(id)
    const text = bodyText(copy.state)
    expect(digest(text)).toBe(
      attachment
        ? '4e44148af369899eb5d89c0d414461679a47525d2ca8536f6017342f4281f8e7'
        : format
          ? 'eda75847e1fb3665d857ecc22f4ba0f4c2da9fec5e9836a0c002ebe6e2b886b0'
          : find
            ? '88bf59fead5fa17508b77f0d12c3d1816fb0c5998ea34121a04705bc9c630857'
            : 'a9897b6ed34c16317e366d075fa1e759be86a1d008ec7dbb1d259b626e0b7929',
    )
    expect(noteLinks(text)).toEqual([id])
    expect(text).toContain('[[Another note]]')
    expect(await reopened.getNote(id)).toMatchObject({
      title,
      pinned: true,
      bodyMd: text,
    })
    expect(await reopened.listNotes()).toMatchObject([{ id, title, pinned: true }])
    const expectedImage = attachment ? Uint8Array.from(readFileSync(join(dir, 'Weekly.png'))) : null
    const meta = expectedImage
      ? {
          id: fileId,
          noteId: id,
          name: 'Weekly.png',
          mime: 'image/png',
          size: expectedImage.length,
        }
      : null
    expect(await reopened.syncRead([fileId])).toMatchObject([{ file: meta }])
    expect(await reopened.syncFileData(fileId)).toEqual(expectedImage)
    expect(text === '![Weekly](devot://file/' + fileId + ')\n' + original).toBe(attachment)
    reopened.close()
  },
)
