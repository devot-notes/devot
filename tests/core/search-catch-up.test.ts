// A save only marks its note stale for search (schema v29); a search and a purge catch the index up
// first, so they read what the notes hold now.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { NoteRecord } from '../../src/core'
import {
  CATCH_UP_SQL,
  openTempSqlite,
  type SqliteAdapter,
  tempSqlitePath,
} from '../support/sqlite-adapter'

function sqlite(path = tempSqlitePath('devot-search-catch-up-')) {
  return openTempSqlite(path)
}

function note(id: string, title: string, bodyMd: string, bodyVersion = 0): NoteRecord {
  return {
    id,
    title,
    titleHlc: `${String(bodyVersion + 1).padStart(13, '0')}-0000-test`,
    bodyMd,
    ydoc: new Uint8Array([1]),
    bodyVersion,
    bookId: null,
    bookHlc: '',
    status: 'none',
    statusHlc: '',
    pinned: false,
    pinnedHlc: '',
    createdAt: 1,
    updatedAt: 1 + bodyVersion,
    deletedAt: null,
    deletedHlc: null,
  }
}

const words = (term: string) => ({
  text: [{ field: 'any' as const, value: term, negate: false }],
  sets: [],
  pinned: null,
})

const stale = (s: SqliteAdapter) =>
  (s.db.prepare('SELECT count(*) AS n FROM search_stale').get() as { n: number }).n
const indexBlocks = (s: SqliteAdapter) =>
  s.db.prepare('SELECT id, block FROM notes_fts_data ORDER BY id').all()
const found = async (s: SqliteAdapter, term: string) =>
  (await s.searchNotes(words(term), 10)).map((n) => n.id)

describe('the search index', () => {
  it('upgrades v31 notes and stale rows without retaining deleted or old terms', async () => {
    const path = tempSqlitePath('devot-search-upgrade-')
    const legacy = new Database(path)
    try {
      for (const file of readdirSync('src-tauri/migrations')
        .filter((f) => /^00(0\d|[12]\d|3[01])_.*\.sql$/.test(f))
        .sort()) {
        legacy.exec(readFileSync(join('src-tauri/migrations', file), 'utf8'))
      }
      legacy.pragma('user_version = 31')
      legacy.exec(`INSERT INTO notes (id, title, title_hlc, body_md, ydoc, created_at, updated_at)
        VALUES ('old', 'Original', '', 'orchard', x'00', 1, 1),
               ('edited', 'Edited', '', 'obsolete', x'00', 1, 1),
               ('deleted', 'Deleted', '', 'vanished', x'00', 1, 1);
        INSERT INTO notes_fts (rowid, title, body_md) SELECT rowid, title, body_md FROM notes;
        DELETE FROM search_stale;
        UPDATE notes SET body_md = 'snapshot' WHERE id = 'edited';
        DELETE FROM notes WHERE id = 'deleted';`)
    } finally {
      legacy.close()
    }
    const s = sqlite(path)
    expect(stale(s)).toBe(0)
    expect(await found(s, 'orchard')).toEqual(['old'])
    expect(await found(s, 'snapshot')).toEqual(['edited'])
    expect(await found(s, 'obsolete')).toEqual([])
    expect(await found(s, 'vanished')).toEqual([])
    expect(s.db.prepare('PRAGMA table_info(search_stale)').all()).toEqual([
      expect.objectContaining({ name: 'rowid' }),
    ])
    expect(s.db.prepare('SELECT title, body_md FROM notes_fts LIMIT 1').get()).toEqual({
      title: null,
      body_md: null,
    })
  })

  it('runs the same catch-up statements as the Rust store', () => {
    const rust = readFileSync('src-tauri/src/storage/search.rs', 'utf8')
    const block = /const CATCH_UP_SQL: \[&str; 3\] = \[([\s\S]*?)\];/.exec(rust)?.[1] ?? ''
    const statements = [...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)
    const spaced = (sql: string) => sql.split(/\s+/).join(' ').trim()
    expect(statements.map(spaced)).toEqual(CATCH_UP_SQL.map(spaced))
  })

  it('scans a lone large candidate until another hit needs ranking', async () => {
    const s = sqlite()
    await s.putNote(note('other', 'Shared', ''))
    await s.putNote(note('draft', 'Obsolete', ''))
    s.catchUpSearchIndex()
    await s.putNote(note('draft', 'Current', 'a'.repeat(300_000) + ' Needle Shared', 1))
    expect(await found(s, 'obsolete')).toEqual([])
    expect(await found(s, 'needle')).toEqual(['draft'])
    expect(await s.searchNotes({ ...words('needle'), pinned: true }, 10)).toEqual([])
    expect(stale(s)).toBe(1)
    const ranked = await found(s, 'shared')
    expect(stale(s)).toBe(0)
    expect(ranked).toEqual(['other', 'draft'])
    expect(await found(s, 'shared')).toEqual(ranked)
  })

  const scoped = (term: string, ids = ['root', 'child'], negate = false) => ({
    ...words(term),
    sets: [{ kind: 'book' as const, ids, negate }],
  })

  it('defers excluded text and image hits but ranks every contender in the notebook tree', async () => {
    const s = sqlite()
    await s.putNote({ ...note('other', 'Needle', ''), bookId: 'outside' })
    await s.putNote({ ...note('peer', 'Shared', ''), bookId: 'root' })
    await s.putNote({ ...note('draft', 'Obsolete', ''), bookId: 'child' })
    s.catchUpSearchIndex()
    s.db.exec(`INSERT INTO note_image_text(rowid, text)
      SELECT rowid, CASE WHEN id = 'other' THEN 'picture' ELSE 'scanner' END
      FROM notes WHERE id IN ('peer', 'other')`)
    const body = 'a'.repeat(300_000) + ' Needle Picture Shared Scanner'
    const edit = (version: number) =>
      s.putNote({ ...note('draft', 'Current', body + version, version), bookId: 'child' })
    await edit(1)
    expect(await s.searchNotes(scoped('obsolete'), 10)).toEqual([])
    expect(await s.searchNotes(scoped('needle', ['root']), 10)).toEqual([])
    const single = await s.searchNotes(scoped('needle'), 10)
    expect(single.map((n) => n.id)).toEqual(['draft'])
    expect(await s.searchNotes(scoped('needle'), 10, 1)).toEqual([])
    expect((await s.searchNotes(scoped('picture'), 10)).map((n) => n.id)).toEqual(['draft'])
    expect(stale(s)).toBe(1)
    const ranked = await s.searchNotes(scoped('shared'), 10)
    expect(stale(s)).toBe(0)
    expect(ranked.map((n) => n.id)).toEqual(['peer', 'draft'])
    expect(await s.searchNotes(scoped('shared'), 1, 1)).toEqual(ranked.slice(1))
    expect(await s.searchNotes(scoped('needle'), 10)).toEqual(single)
    await edit(2)
    const images = await s.searchNotes(scoped('scanner'), 10)
    expect(stale(s)).toBe(0)
    expect(images.map((n) => n.id).sort()).toEqual(['draft', 'peer'])
    expect(await s.searchNotes(scoped('scanner'), 10)).toEqual(images)
    await edit(3)
    expect(await s.searchNotes(scoped('needle', ['outside'], true), 10)).toHaveLength(1)
    expect(stale(s)).toBe(0)
    await edit(4)
    expect(await found(s, 'needle')).toEqual(['other', 'draft'])
    expect(stale(s)).toBe(0)
  })

  it.each([32, 33])('bounds the notebook probe with %i excluded hits', async (count) => {
    const s = sqlite()
    for (let i = 0; i < count; i++)
      await s.putNote({ ...note('other-' + i, 'Common', ''), bookId: 'outside' })
    s.catchUpSearchIndex()
    await s.putNote({ ...note('draft', 'Common', 'a'.repeat(300_000)), bookId: 'child' })
    expect((await s.searchNotes(scoped('common'), 10)).map((n) => n.id)).toEqual(['draft'])
    expect(stale(s)).toBe(count === 32 ? 1 : 0)
  })

  it('matches the trigram fold and field boundaries before and after idle indexing', async () => {
    const s = sqlite()
    await s.putNote(
      note('draft', 'Heading', 'a'.repeat(300_000) + ' \u017fee\u212a \u540c\u6b65\u8ba1\u5212'),
    )
    const matches = async () => [
      await found(s, 'seek'),
      await found(s, '\u540c\u6b65\u8ba1'),
      await s.searchNotes(
        { ...words('seek'), text: [{ field: 'title', value: 'seek', negate: false }] },
        10,
      ),
    ]
    const first = await matches()
    expect(stale(s)).toBe(1)
    s.catchUpSearchIndex()
    expect(await matches()).toEqual([['draft'], ['draft'], []])
    expect(first).toEqual(await matches())
  })

  it('keeps trigram matches across embedded NULs in a large candidate', async () => {
    for (const field of ['title', 'body', 'image']) {
      const s = sqlite()
      const term = 'nee\0dle'
      await s.putNote(
        note(
          'draft',
          field === 'title' ? term : 'Draft',
          'a'.repeat(300_000) + (field === 'body' ? term : ''),
        ),
      )
      if (field === 'image') {
        s.db
          .prepare(
            "INSERT INTO note_image_text(rowid, text) SELECT rowid, ? FROM notes WHERE id = 'draft'",
          )
          .run(term)
      }
      expect(await found(s, 'needle')).toEqual(['draft'])
      expect(stale(s)).toBe(0)
      expect(await found(s, 'needle')).toEqual(['draft'])
    }
  })

  it('catches up multiple stale notes and includes image-only matches', async () => {
    const s = sqlite()
    await s.putNote(note('other', 'Other', ''))
    await s.putNote(note('draft', 'Draft', 'a'.repeat(300_000)))
    expect(await found(s, 'other')).toEqual(['other'])
    expect(stale(s)).toBe(0)
    s.db.exec(
      `INSERT INTO note_image_text(rowid, text) SELECT rowid, 'needle' FROM notes WHERE id = 'other'`,
    )
    await s.putNote(note('draft', 'Draft', 'a'.repeat(300_000) + ' needle', 1))
    expect(await found(s, 'needle')).toEqual(['draft', 'other'])
    expect(stale(s)).toBe(0)
  })

  it('is left alone by a save and caught up by the next search', async () => {
    const s = sqlite()
    await s.putNote(note('plan', 'Launch plan', 'The relay goes first.'))
    expect(await found(s, 'relay')).toEqual(['plan'])
    const indexed = indexBlocks(s)

    await s.putNote(note('plan', 'Launch day', 'Snapshot first.', 1))
    expect(indexBlocks(s)).toEqual(indexed)
    expect(stale(s)).toBe(1)

    expect(await found(s, 'snapshot')).toEqual(['plan'])
    expect(await found(s, 'relay')).toEqual([])
    expect(await found(s, 'day')).toEqual(['plan'])
    expect(stale(s)).toBe(0)
    s.db.exec(`INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')`)
  })

  it('is caught up only by a search that reads it', async () => {
    const s = sqlite()
    await s.putNote(note('plan', 'Launch plan', 'The relay goes first.'))
    const short = { ...words('re'), pinned: false }
    expect((await s.searchNotes(short, 10)).map((n) => n.id)).toEqual(['plan'])
    expect(stale(s)).toBe(1)

    const without = {
      ...words('orbit'),
      text: [{ field: 'any' as const, value: 'orbit', negate: true }],
    }
    expect((await s.searchNotes(without, 10)).map((n) => n.id)).toEqual(['plan'])
    expect(stale(s)).toBe(0)
  })

  it('stays whole when an indexed note with no text is purged', async () => {
    const s = sqlite()
    await s.putNote({ ...note('empty', '', ''), deletedAt: 5, deletedHlc: '5' })
    await s.putNote(note('kept', 'Kept', 'Kept'))
    s.catchUpSearchIndex()
    s.db.exec(`INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')`)
    await s.purgeNote('empty', 6, '0000000000006-0000-test')
    expect(stale(s)).toBe(0)
    s.db.exec(`INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')`)
    expect(await found(s, 'kept')).toEqual(['kept'])
  })

  it('loses the text it held for a purged note, from the file too, after later edits', async () => {
    const path = tempSqlitePath('devot-search-catch-up-')
    const s = sqlite(path)
    const indexed = 'Qxjzvwkpfyb '.repeat(400)
    const edited = 'Mbvtrqzhwkd '.repeat(400)
    await s.putNote(note('gone', 'Gone', indexed))
    await s.putNote(note('kept', 'Kept', 'Kept'))
    expect(await found(s, 'qxjzvwkpfyb')).toEqual(['gone'])
    await s.putNote({ ...note('gone', 'Gone', edited, 1), deletedAt: 5, deletedHlc: '5' })
    await s.purgeNote('gone', 6, '0000000000006-0000-test')
    expect(stale(s)).toBe(0)
    expect(await found(s, 'kept')).toEqual(['kept'])
    s.db.exec(`INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')`)
    s.db.exec(`CREATE VIRTUAL TABLE temp.purge_vocab USING fts5vocab(main, notes_fts, 'row')`)
    const terms = (s.db.prepare('SELECT term FROM purge_vocab').all() as { term: string }[]).map(
      (row) => row.term,
    )
    for (const word of ['qxjzvwkpfyb', 'mbvtrqzhwkd']) {
      expect(await found(s, word)).toEqual([])
      for (let i = 0; i < word.length - 2; i++) expect(terms).not.toContain(word.slice(i, i + 3))
    }
    s.db.pragma('wal_checkpoint(TRUNCATE)')
    s.close()
    const bytes = readFileSync(path)
    for (const word of ['Qxjzvwkpfyb', 'Mbvtrqzhwkd']) {
      expect(bytes.includes(word)).toBe(false)
      const lower = word.toLowerCase()
      const left = [...Array(lower.length - 2).keys()]
        .map((i) => lower.slice(i, i + 3))
        .filter((trigram) => bytes.includes(trigram))
      expect(left).toEqual([])
    }
  })
})
