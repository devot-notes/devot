import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import {
  BODY,
  highlightTerms,
  matchSegments,
  searchPattern,
  bodyExcerpt,
  parseSearch,
  searchPlan,
  resolveSearch,
  searchValue,
  bookQuery,
  tagQuery,
  tagClause,
  renameTagInQuery,
  MAX_TERM_CHARS,
  SEARCH_LIMIT,
  type BookRecord,
  type NoteService,
  type SearchClause,
  type SearchScope,
  type TagRecord,
} from '../../src/core'
import { pinTagNames, resolveSearchBranches } from '../../src/core/search'
import { expectWithinBudget } from '../support/budget'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

function setup() {
  const storage = tempSqliteAdapter('devot-search-')
  const { notes, books, tags } = coreServices(storage)
  return { storage, notes, books, tags }
}

async function note(notes: NoteService, title: string, body: string, bookId: string | null = null) {
  const id = await notes.create(title, bookId)
  const opened = await notes.open(id)
  const doc = new Y.Doc()
  Y.applyUpdate(doc, opened.state)
  const before = Y.encodeStateVector(doc)
  doc.getText(BODY).insert(0, body)
  await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
  await notes.flush()
  return id
}

const titles = async (notes: NoteService, query: string, scope?: SearchScope) =>
  (await notes.search(query, scope)).found.map((n) => n.title).sort()

const any = (value: string, negate = false): SearchClause => ({
  field: 'any',
  value,
  negate,
})

// "\u540c\u6b65\u65b9\u6848" is a four-character Chinese phrase ("sync plan");
// "\u540c\u6b65" is its two-character first word.
const SYNC_PLAN = '\u540c\u6b65\u65b9\u6848'
const SYNC = '\u540c\u6b65'

interface ExcerptCase {
  name: string
  parts: [text: string, times: number][]
  terms: string[]
  excerpt: string | null
}
const EXCERPT_CASES = JSON.parse(
  readFileSync(join(import.meta.dirname, '../support/excerpts.json'), 'utf8'),
) as ExcerptCase[]
const excerptBody = (parts: ExcerptCase['parts']) => parts.map(([t, n]) => t.repeat(n)).join('')

// 200 excerpts (a full page) of 110 KB bodies: reading each body whole took about a second.
const EXCERPTS_BUDGET_MS = 100

describe('parseSearch', () => {
  it('keeps escaped double quotes in a phrase and respects the following clause', () => {
    expect(parseSearch(String.raw`-body:"say \"yes\" now" tag:work`)).toEqual([
      { field: 'body', value: 'say "yes" now', negate: true },
      { field: 'tag', value: 'work', negate: false },
    ])
    for (const name of ['a b\\', 'a b\\\\c', 'a b\\c']) {
      expect(parseSearch(`in:${searchValue(name)}`)[0]?.value).toBe(name)
    }
  })

  it('clips a long pasted phrase at a code point boundary without losing the next term', () => {
    const prefix = 'x'.repeat(MAX_TERM_CHARS - 1) + '\u{1f600}'
    expect(parseSearch(`"${prefix}${'a'.repeat(100000)}" next`)).toEqual([any(prefix), any('next')])
  })

  it('matches literal quotes in an indexed phrase', async () => {
    const { notes } = setup()
    await note(notes, 'A', 'say "yes" now')
    await note(notes, 'B', 'say yes now')
    expect(await titles(notes, String.raw`body:"say \"yes\" now"`)).toEqual(['A'])
  })

  it('splits on spaces and keeps quoted phrases whole', () => {
    expect(parseSearch('  yjs   "offline merge"  relay ')).toEqual([
      any('yjs'),
      any('offline merge'),
      any('relay'),
    ])
  })

  it('ignores empty input and an unclosed quote', () => {
    expect(parseSearch('   ')).toEqual([])
    expect(parseSearch('""')).toEqual([])
    expect(parseSearch('"open quote')).toEqual([any('open quote')])
  })

  it('reads every qualifier, in any case', () => {
    expect(parseSearch('book:Work TAG:sync Status:active title:plan body:relay')).toEqual([
      { field: 'book', value: 'Work', negate: false },
      { field: 'tag', value: 'sync', negate: false },
      { field: 'status', value: 'active', negate: false },
      { field: 'title', value: 'plan', negate: false },
      { field: 'body', value: 'relay', negate: false },
    ])
  })

  it('quotes values with spaces, and phrases after any qualifier', () => {
    expect(parseSearch('book:"Weekly notes" tag:"to read" title:"sync plan" body:"a b"')).toEqual([
      { field: 'book', value: 'Weekly notes', negate: false },
      { field: 'tag', value: 'to read', negate: false },
      { field: 'title', value: 'sync plan', negate: false },
      { field: 'body', value: 'a b', negate: false },
    ])
    expect(parseSearch('book:"Weekly notes')).toEqual([
      { field: 'book', value: 'Weekly notes', negate: false },
    ])
  })

  it('excludes terms, phrases and qualifiers with a leading minus', () => {
    expect(parseSearch('-draft -"old plan" -tag:done -book:"Weekly notes"')).toEqual([
      any('draft', true),
      any('old plan', true),
      { field: 'tag', value: 'done', negate: true },
      { field: 'book', value: 'Weekly notes', negate: true },
    ])
  })

  it('reads statuses by display name or ID', () => {
    const status = (q: string) => parseSearch(q).map((c) => [c.field, c.value])
    expect(status('status:"On Hold"')).toEqual([['status', 'on_hold']])
    expect(status('status:on_hold status:on-hold status:ON-HOLD')).toEqual([
      ['status', 'on_hold'],
      ['status', 'on_hold'],
      ['status', 'on_hold'],
    ])
    expect(status('status:"No Status" status:none')).toEqual([
      ['status', 'none'],
      ['status', 'none'],
    ])
    expect(status('status:Completed status:dropped status:Active')).toEqual([
      ['status', 'completed'],
      ['status', 'dropped'],
      ['status', 'active'],
    ])
  })

  it('reads malformed input as plain text', () => {
    expect(parseSearch('book: -')).toEqual([any('book:'), any('-')])
    expect(parseSearch('status:urgent')).toEqual([any('status:urgent')])
    expect(parseSearch('-status:"later on"')).toEqual([any('status:"later on"', true)])
    expect(parseSearch('https://example.com due:today')).toEqual([
      any('https://example.com'),
      any('due:today'),
    ])
    expect(parseSearch('a-b --c')).toEqual([any('a-b'), any('-c', true)])
    expect(parseSearch('tag:""')).toEqual([any('tag:""')])
  })

  it('reads bookId:, tagId: and pinned:, and excludes them', () => {
    const id = '0192A6F0-0000-7000-8000-0000000000B1'
    expect(parseSearch(`bookId:${id} -tagid:${id} PINNED:Yes -pinned:0 pinned:"false"`)).toEqual([
      { field: 'bookId', value: id.toLowerCase(), negate: false },
      { field: 'tagId', value: id.toLowerCase(), negate: true },
      { field: 'pinned', value: 'true', negate: false },
      { field: 'pinned', value: 'false', negate: true },
      { field: 'pinned', value: 'false', negate: false },
    ])
  })

  it('reads a malformed ID or pinned value as plain text', () => {
    expect(parseSearch('bookId:abc tagId: pinned:maybe pinned:""')).toEqual([
      any('bookId:abc'),
      any('tagId:'),
      any('pinned:maybe'),
      any('pinned:""'),
    ])
    // A UUID of another version is no ID of Devot's.
    expect(parseSearch('bookId:0192a6f0-0000-4000-8000-0000000000b1')).toEqual([
      any('bookId:0192a6f0-0000-4000-8000-0000000000b1'),
    ])
  })

  it('reads single-quoted phrases where a clause or a value starts, and apostrophes as letters', () => {
    expect(parseSearch("'sync plan' -'old plan' book:'Weekly notes' title:'a b'")).toEqual([
      any('sync plan'),
      any('old plan', true),
      { field: 'book', value: 'Weekly notes', negate: false },
      { field: 'title', value: 'a b', negate: false },
    ])
    // The closing quote is the one before a space: 'don't stop' is one phrase.
    expect(parseSearch("'don't stop' next")).toEqual([any("don't stop"), any('next')])
    expect(parseSearch(`'say "hi"' "it's"`)).toEqual([any('say "hi"'), any("it's")])
    expect(parseSearch("don't 'tis rock'n'roll")).toEqual([
      any("don't"),
      any("'tis"),
      any("rock'n'roll"),
    ])
  })

  it('reads an unclosed single quote as text, and an empty phrase as nothing', () => {
    expect(parseSearch("'unclosed phrase")).toEqual([any("'unclosed"), any('phrase')])
    expect(parseSearch("book:'unclosed")).toEqual([
      { field: 'book', value: "'unclosed", negate: false },
    ])
    expect(parseSearch("x '' y")).toEqual([any('x'), any('y')])
    expect(parseSearch("tag:''")).toEqual([any("tag:''")])
  })

  it('keeps at most ten clauses of at most 100 characters', () => {
    expect(parseSearch(Array.from({ length: 12 }, (_, i) => `w${i}`).join(' '))).toHaveLength(10)
    expect(parseSearch(`title:${'x'.repeat(150)}`)[0]?.value).toHaveLength(100)
  })
})

describe('resolveSearch', () => {
  const book = (id: string, name: string, parentId: string | null = null): BookRecord => ({
    id,
    name,
    nameHlc: 'h',
    parentId,
    parentHlc: 'h',
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    deletedHlc: null,
    aiAccess: false,
    aiAccessHlc: '',
    icon: null,
    iconColor: null,
    iconHlc: '',
    sortKey: '',
    sortKeyHlc: '',
  })
  const tag = (id: string, name: string): TagRecord => ({
    id,
    name,
    nameHlc: 'h',
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    deletedHlc: null,
    color: null,
    colorHlc: '',
  })
  const books = [book('w', 'Work'), book('p', 'Projects', 'w'), book('h', 'Home')]
  const tags = [tag('s', 'Sync'), tag('r', 'to read')]

  it('finds notebooks with their sub-notebooks, and tags, by name in any case', () => {
    const q = resolveSearch(parseSearch('book:WORK tag:sync tag:"TO READ" plan'), { books, tags })
    expect(q).toEqual({
      text: [{ field: 'any', value: 'plan', negate: false }],
      sets: [
        { kind: 'book', ids: ['w', 'p'], negate: false },
        { kind: 'tag', ids: ['s'], negate: false },
        { kind: 'tag', ids: ['r'], negate: false },
      ],
      pinned: null,
    })
  })

  it('finishes each namesake level before deeper children, including nested roots', () => {
    const rows = [0, 0, 0, 0, 0, 2, 5, 2].map((parent, i) =>
      book(String(i), i === 2 || i === 5 ? 'Inbox' : 'Archive', String(parent)),
    )
    // 5 and 7 are siblings, while 5 has its own child. Its duplicate
    // appearance as a root must not move 6 ahead of the shallower 7.
    const query = resolveSearch(parseSearch('in:Inbox'), {
      books: rows,
      tags,
      nameable: [rows[2]!, rows[5]!],
    })
    expect(query?.sets[0]?.ids).toEqual(['2', '5', '7', '6'])
    const nestedFirst = resolveSearch(parseSearch('in:Inbox'), {
      books: rows,
      tags,
      nameable: [rows[5]!, rows[2]!],
    })
    expect(nestedFirst?.sets[0]?.ids).toEqual(['5', '6', '2', '7'])
  })

  it('expands all namesakes in a large library within one search budget', (context) => {
    const many = Array.from({ length: 10_000 }, (_, i) =>
      book(String(i), i % 50 === 0 ? 'Inbox' : 'Notes', i % 50 === 1 ? String(i - 1) : null),
    )
    const clauses = parseSearch('in:Inbox')
    const timings: number[] = []
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now()
      const query = resolveSearch(clauses, { books: many, tags })
      timings.push(performance.now() - start)
      expect(query?.sets[0]?.ids).toHaveLength(400)
    }
    expectWithinBudget(context, timings.sort((a, b) => a - b)[2]!, 50)
  })

  it('preserves branch order and keeps scope and name visibility local to one query', () => {
    const { branches } = searchPlan('#sync -#unknown in:Work (red OR blue) (pear OR apple)')
    const scope = { bookId: 'w', filter: null }
    const queries = resolveSearchBranches(branches, { books, tags, scope })
    expect(queries).toHaveLength(4)
    expect(queries).toEqual(branches.map((branch) => resolveSearch(branch, { books, tags, scope })))
    expect(resolveSearchBranches(branches, { books, tags, scope, nameable: [] })).toEqual([])
    const plain = resolveSearchBranches(branches, { books, tags: [] })
    expect(plain[0]?.text[0]?.value).toBe('#sync')
    expect(plain[0]?.sets).toHaveLength(1)
    queries[0]!.sets[0]!.ids.length = 0
    queries[0]!.sets[1]!.ids.length = 0
    expect(queries[1]!.sets[0]!.ids).toEqual(['w', 'p'])
    expect(queries[1]!.sets[1]!.ids).toEqual(['s'])
  })

  it('matches nothing for an unknown name, and excludes nothing for an excluded one', () => {
    expect(resolveSearch(parseSearch('book:Nowhere plan'), { books, tags })).toBeNull()
    expect(resolveSearch(parseSearch('-tag:nowhere plan'), { books, tags })).toEqual({
      text: [{ field: 'any', value: 'plan', negate: false }],
      sets: [],
      pinned: null,
    })
  })

  it('finds and excludes a notebook whose name is longer than a text value', () => {
    const long = `Archive ${'x'.repeat(MAX_TERM_CHARS + 42)}`
    const all = [...books, book('a', long)]
    expect(resolveSearch(parseSearch(`book:"${long}"`), { books: all, tags })?.sets).toEqual([
      { kind: 'book', ids: ['a'], negate: false },
    ])
    expect(resolveSearch(parseSearch(`-book:"${long}"`), { books: all, tags })?.sets).toEqual([
      { kind: 'book', ids: ['a'], negate: true },
    ])
    expect([...parseSearch(`title:"${long}"`)[0]!.value]).toHaveLength(MAX_TERM_CHARS)
  })

  it('narrows to the current view', () => {
    const view = (scope: SearchScope) => resolveSearch([any('x')], { books, tags, scope })
    expect(view({ bookId: 'w', filter: null })?.sets).toEqual([
      { kind: 'book', ids: ['w', 'p'], negate: false },
    ])
    expect(view({ bookId: null, filter: { kind: 'status', status: 'active' } })?.sets).toEqual([
      { kind: 'status', ids: ['active'], negate: false },
    ])
    expect(view({ bookId: 'h', filter: { kind: 'tag', tagId: 's' } })?.sets).toEqual([
      { kind: 'book', ids: ['h'], negate: false },
      { kind: 'tag', ids: ['s'], negate: false },
    ])
    expect(view({ bookId: null, filter: { kind: 'pinned' } })?.pinned).toBe(true)
    expect(view({ bookId: null, filter: null })?.pinned).toBeNull()
  })

  it('reads pinned: as a three-way choice, and -pinned: as its opposite', () => {
    const pinned = (q: string, scope?: SearchScope) =>
      resolveSearch(parseSearch(q), { books, tags, scope })?.pinned
    expect(pinned('x pinned:true')).toBe(true)
    expect(pinned('x pinned:false')).toBe(false)
    expect(pinned('x -pinned:true')).toBe(false)
    expect(pinned('x -pinned:false')).toBe(true)
    expect(pinned('x pinned:true pinned:yes')).toBe(true)
    expect(resolveSearch(parseSearch('pinned:true pinned:no'), { books, tags })).toBeNull()
    const scope: SearchScope = { bookId: null, filter: { kind: 'pinned' } }
    expect(resolveSearch(parseSearch('pinned:false'), { books, tags, scope })).toBeNull()
    expect(pinned('pinned:true', scope)).toBe(true)
  })

  const ids = {
    work: '0192a6f0-0000-7000-8000-0000000000a1',
    sub: '0192a6f0-0000-7000-8000-0000000000a2',
    home: '0192a6f0-0000-7000-8000-0000000000a3',
    tag: '0192a6f0-0000-7000-8000-0000000000c1',
  }
  const byId = [book(ids.work, 'Work'), book(ids.sub, 'Sub', ids.work), book(ids.home, 'Home')]
  const byIdTags = [tag(ids.tag, 'Sync')]

  it('finds a notebook by ID with its sub-notebooks, and a tag by ID', () => {
    const q = resolveSearch(parseSearch(`bookId:${ids.work} -tagId:${ids.tag.toUpperCase()}`), {
      books: byId,
      tags: byIdTags,
    })
    expect(q?.sets).toEqual([
      { kind: 'book', ids: [ids.work, ids.sub], negate: false },
      { kind: 'tag', ids: [ids.tag], negate: true },
    ])
  })

  it('matches nothing for an unknown ID, and excludes nothing for an excluded one', () => {
    const unknown = '0192a6f0-0000-7000-8000-0000000000ff'
    const context = { books: byId, tags: byIdTags }
    expect(resolveSearch(parseSearch(`bookId:${unknown}`), context)).toBeNull()
    expect(resolveSearch(parseSearch(`tagId:${unknown}`), context)).toBeNull()
    expect(
      resolveSearch(parseSearch(`x -bookId:${unknown} -tagId:${unknown}`), context)?.sets,
    ).toEqual([])
  })

  it('names only the notebooks it may name by ID', () => {
    const nameable = [byId[2]!]
    const context = { books: byId, tags: byIdTags, nameable }
    expect(resolveSearch(parseSearch(`bookId:${ids.work}`), context)).toBeNull()
    expect(resolveSearch(parseSearch(`bookId:${ids.home}`), context)?.sets).toEqual([
      { kind: 'book', ids: [ids.home], negate: false },
    ])
  })
})

describe('highlighting', () => {
  it('collects the words to mark in titles and bodies', () => {
    expect(highlightTerms(parseSearch('plan title:week body:relay -draft tag:x'))).toEqual({
      title: ['plan', 'week'],
      body: ['plan', 'relay'],
    })
  })

  it('splits text into matched and unmatched runs, in any case', () => {
    expect(matchSegments('Weekly plan: PLANS', searchPattern(['plan', 'week']))).toEqual([
      { text: 'Week', match: true },
      { text: 'ly ', match: false },
      { text: 'plan', match: true },
      { text: ': ', match: false },
      { text: 'PLAN', match: true },
      { text: 'S', match: false },
    ])
    expect(matchSegments('a.b*c', searchPattern(['.b*']))).toEqual([
      { text: 'a', match: false },
      { text: '.b*', match: true },
      { text: 'c', match: false },
    ])
    expect(matchSegments('nothing', searchPattern([]))).toEqual([{ text: 'nothing', match: false }])
    expect(matchSegments('', searchPattern(['x']))).toEqual([])
  })
})

describe('bodyExcerpt', () => {
  it('starts a long excerpt after a dot-terminated metadata block', () => {
    const body =
      '---\r\ntitle: Metadata\r\n...\r\n\r\nBody text\r\n\r\n---\r\n\r\n' + 'rest '.repeat(3000)
    expect(bodyExcerpt(body, ['Body'])).toMatch(/^Body text/)
    expect(bodyExcerpt(body, ['Metadata'])).toBeUndefined()
  })

  it('cuts the body around the first term found, folding case beyond ASCII', () => {
    // "\u00c4rger" is the German word "anger" with a capital A umlaut.
    expect(bodyExcerpt('Kein \u00c4rger im Team', ['missing', '\u00e4RGER'])).toBe(
      'Kein \u00c4rger im Team',
    )
    const body = `${'x'.repeat(100)}needle${'y'.repeat(300)}`
    expect(bodyExcerpt(body, ['NEEDLE'])).toBe(`\u2026${'x'.repeat(40)}needle${'y'.repeat(114)}`)
    expect(bodyExcerpt(body, ['absent'])).toBeUndefined()
    expect(bodyExcerpt('', ['x'])).toBeUndefined()
  })

  it('starts at the beginning of a word, never inside one', () => {
    // The 40th character before the term lands inside "abcdefghij" (index 70
    // of the body; its word starts at 66): the excerpt starts at the next word.
    const body = `${'abcdefghij '.repeat(10)}needle here`
    const cut = bodyExcerpt(body, ['needle'])
    expect(cut).toBe(`…${body.slice(77)}`)
    expect(cut?.startsWith('…abcdefghij needle')).toBe(false)
    // Where the 40th character is a word's first, nothing moves.
    expect(bodyExcerpt(`${'abcdefghi '.repeat(10)}needle`, ['needle'])).toBe(
      `…${'abcdefghi '.repeat(10).slice(60)}needle`,
    )
    const word = `${'x'.repeat(100)}needle`
    expect(bodyExcerpt(word, ['needle'])).toBe(`…${'x'.repeat(40)}needle`)
    const chinese = `${SYNC_PLAN.repeat(20)}marker`
    expect(bodyExcerpt(chinese, ['marker'])?.startsWith('…')).toBe(true)
    expect(bodyExcerpt(chinese, ['marker'])).toBe(`…${chinese.slice(80 - 40)}`)
  })

  // Shared with the Rust store (storage/tests.rs): long bodies, read only around the place a word is found.
  it.each(EXCERPT_CASES)('$name', ({ parts, terms, excerpt }) => {
    expect(bodyExcerpt(excerptBody(parts), terms) ?? null).toBe(excerpt)
  })

  it('reads only a stretch of a long body, however long it is', (context) => {
    const line = 'lorem ipsum **dolor** sit [amet](https://devot.app/amet) consectetur\n'
    const body = `${line.repeat(800)}\nthe needle here\n\n${line.repeat(800)}`
    expect(bodyExcerpt(body, ['needle'])).toMatch(/amet consectetur the needle here lorem/)
    const start = performance.now()
    for (let i = 0; i < 100; i += 1) {
      bodyExcerpt(body, ['needle'])
      bodyExcerpt(body, ['absent'])
    }
    expectWithinBudget(context, performance.now() - start, EXCERPTS_BUDGET_MS)
  })
})

describe('full-text search on SQLite', () => {
  it('combines range filters with titles and short Unicode terms', async () => {
    const { notes } = setup()
    await note(notes, 'Plan', 'red\n\u53d1\u5e03 \u660e\u5929')
    await note(notes, 'Other', '\u53d1\u5e03 \u660e\u5929')
    expect(await titles(notes, 'title:Plan line:(\u53d1\u5e03 \u660e\u5929 -red)')).toEqual([
      'Plan',
    ])
  })

  it('checks all terms against the same line, Markdown block or section', async () => {
    const cases = JSON.parse(
      readFileSync(join(import.meta.dirname, '../support/range-search.json'), 'utf8'),
    ) as { body: string; line: boolean; block: boolean; section: boolean }[]
    const { notes } = setup()
    for (const [i, entry] of cases.entries()) await note(notes, String(i), entry.body)
    for (const field of ['line', 'block', 'section'] as const) {
      const expected = cases.flatMap((entry, i) => (entry[field] ? [String(i)] : [])).sort()
      expect(await titles(notes, `${field}:(red blue)`)).toEqual(expected)
    }
  })

  it('skips negative-only groups when choosing a matching excerpt', async () => {
    const { notes } = setup()
    await note(notes, 'First', 'intro\nred blue\nblue')
    expect((await notes.search('line:(-red) line:(blue -red)')).found[0]?.excerpt).toBe('blue')
  })

  it('bounds alternatives, exclusions, phrases and independent range groups', async () => {
    const { notes } = setup()
    await note(notes, 'First', 'red elsewhere\r\nred blue pear\npear green')
    await note(notes, 'Second', 'red\nblue pear\ngreen')
    expect(await titles(notes, 'line:(red (blue OR black))')).toEqual(['First'])
    expect(await titles(notes, 'line:(red "blue pear") line:(pear green)')).toEqual(['First'])
    expect(await titles(notes, 'line:(blue -red)')).toEqual(['Second'])
    expect(await titles(notes, 'line:red -line:green')).toEqual([])
    expect(await titles(notes, 'line:(red blue) OR title:Second')).toEqual(['First', 'Second'])
    expect((await notes.search('line:(red blue)')).found[0]?.excerpt).toBe('red blue pear')
    expect(await titles(notes, 'line:(red blue')).toEqual([])
    expect(parseSearch('"line:red"')).toEqual([any('line:red')])
  })

  it('locates every task marker in the shared Markdown using editor offsets', async () => {
    const { visitTaskLines } = await import('../../src/core/taskSearch')
    const cases = JSON.parse(
      readFileSync(join(import.meta.dirname, '../support/task-search.json'), 'utf8'),
    ) as { body: string; tasks: unknown[] }[]
    for (const { body, tasks } of cases) {
      const rows: unknown[] = []
      visitTaskLines(body, (row) => {
        rows.push(row)
        return false
      })
      expect({ body, tasks: rows }).toEqual({ body, tasks })
    }
  })

  it('agrees with the native task search fixtures', async () => {
    const cases = JSON.parse(
      readFileSync(join(import.meta.dirname, '../support/task-search.json'), 'utf8'),
    ) as { body: string; todo: boolean; done: boolean }[]
    const { notes } = setup()
    for (const [i, entry] of cases.entries()) await note(notes, String(i), entry.body)
    for (const state of ['todo', 'done'] as const) {
      const expected = cases.flatMap((entry, i) => (entry[state] ? [String(i)] : [])).sort()
      expect(await titles(notes, `task-${state}:release`)).toEqual(expected)
    }
  })

  it('searches task lines by completion state and combines them with other scopes', async () => {
    const { notes } = setup()
    await note(notes, 'Open', 'release in prose\n- [ ] Release \u65b0\u7248\n- [x] review')
    await note(notes, 'Done', '> 1. [X] release \u65b0\u7248')
    await note(
      notes,
      'Other',
      '---\n- [ ] release\n---\n~~~md\n- [x] release\n~~~\n\n    - [ ] release',
    )
    expect(await titles(notes, 'task:RELEASE')).toEqual(['Done', 'Open'])
    expect(await titles(notes, 'TASK-todo:"release \u65b0\u7248"')).toEqual(['Open'])
    expect(await titles(notes, 'task-done:\u65b0\u7248')).toEqual(['Done'])
    expect(await titles(notes, 'task:release -task-done:release')).toEqual(['Open'])
    expect(await titles(notes, '-task:release')).toEqual(['Other'])
    expect(await titles(notes, 'title:open (task-done:review OR task-todo:missing)')).toEqual([
      'Open',
    ])
    expect(await titles(notes, 'task-todo:(review OR release)')).toEqual(['Open'])
    expect(await titles(notes, 'task-done:(review OR "release \u65b0\u7248")')).toEqual([
      'Done',
      'Open',
    ])
    expect((await notes.search('task-todo:release')).found[0]?.excerpt).toBe('Release \u65b0\u7248')
    expect((await notes.search('task-todo:release')).found[0]?.task).toEqual({
      at: 20,
      checked: false,
    })
    expect((await notes.search('task-done:release')).found[0]?.task).toEqual({
      at: 6,
      checked: true,
    })
    expect((await notes.search('-task:release')).found[0]?.task).toBeUndefined()
    expect(await titles(notes, 'task-todo:review')).toEqual([])
    expect(await titles(notes, 'task:"\u65b0\u7248 review"')).toEqual([])
    expect(parseSearch('"task-todo:release"')).toEqual([any('task-todo:release')])
    expect(parseSearch('task:')).toEqual([any('task:')])
  })

  it('looks up shared filters once for a group without retaining them for the next search', async () => {
    const { notes, storage } = setup()
    const name = vi.fn<() => string>(() => 'Work')
    const tags = vi.spyOn(storage, 'listTags').mockResolvedValue([
      {
        id: '01950000-0000-7000-8000-000000000001',
        get name() {
          return name()
        },
      } as TagRecord,
    ])
    const reads = vi.spyOn(storage, 'searchNotes').mockResolvedValue([])
    const query = 'tag:Work (red OR blue) (pear OR apple)'
    await notes.search(query)
    expect(tags).toHaveBeenCalledOnce()
    expect(name).toHaveBeenCalledOnce()
    expect(reads).toHaveBeenCalledTimes(4)
    name.mockReturnValue('Renamed')
    await notes.search(query)
    expect(name).toHaveBeenCalledTimes(2)
    expect(reads).toHaveBeenCalledTimes(4)
  })

  it('queries equivalent alternatives once without collapsing different scopes or terms', async () => {
    const { notes, storage } = setup()
    const reads = vi.spyOn(storage, 'searchNotes').mockResolvedValue([])
    const query =
      'title:report is:active OR title:report status:active OR body:report status:active OR title:report is:dropped'
    await notes.search(query)
    expect(reads).toHaveBeenCalledTimes(3)
    expect(reads.mock.calls.map(([q]) => [q.text[0]!.field, q.sets[0]!.ids[0]])).toEqual([
      ['title', 'active'],
      ['body', 'active'],
      ['title', 'dropped'],
    ])
    await notes.search('title:report is:active')
    expect(reads).toHaveBeenCalledTimes(4)
  })

  it('binds adjacent terms before OR, respects nested groups and deduplicates overlaps', async () => {
    const { notes } = setup()
    await note(notes, 'Alpha', 'red apple')
    await note(notes, 'Beta', 'blue pear')
    await note(notes, 'Gamma', 'red pear')
    await note(notes, 'Delta', 'blue apple')
    expect(await titles(notes, 'red apple OR blue pear')).toEqual(['Alpha', 'Beta'])
    expect(await titles(notes, '(red OR (blue title:Beta)) pear')).toEqual(['Beta', 'Gamma'])
    expect(await titles(notes, 'red (apple OR pear) -title:Gamma')).toEqual(['Alpha'])
    expect(await titles(notes, '(red OR blue) (apple OR pear)')).toEqual([
      'Alpha',
      'Beta',
      'Delta',
      'Gamma',
    ])
    expect(await titles(notes, 'red OR apple')).toEqual(['Alpha', 'Delta', 'Gamma'])
    expect(await titles(notes, 'tag:missing OR title:Beta')).toEqual(['Beta'])
    expect(
      await titles(notes, 'red OR blue', { bookId: null, filter: { kind: 'pinned' } }),
    ).toEqual([])
  })

  it('preserves legacy tag spelling and only retargets the tag actually named', () => {
    const one = { id: '1', name: String.raw`a \ b` }
    const two = { id: '2', name: String.raw`a \\ b` }
    const saved = String.raw`tag:"a \\ b"`
    expect(parseSearch(saved)[0]?.value).toBe(two.name)
    expect(tagClause({ id: '3', name: "a' b\\" })).toBe(`tag:"a' b\\"`)
    const full = 'w'.repeat(989) + ' tag:"a b")'
    expect(full).toHaveLength(1000)
    expect(renameTagInQuery(full, { id: '1', name: 'a b' }, 'c d')).toBe(full.replace('a b', 'c d'))
    expect(renameTagInQuery('( tag:old title:plan', { id: '1', name: 'old' }, 'new)OR')).toBe(
      '( tag:"new)OR" title:plan',
    )
    expect(tagClause(two)).toBe(String.raw`tag:'a \\ b'`)
    expect(parseSearch(tagClause(two))).toEqual(parseSearch(saved))
    expect(renameTagInQuery(saved, one, 'other')).toBe(saved)
    expect(renameTagInQuery(saved, two, 'other')).toBe('tag:other')
    expect(renameTagInQuery('tag:"old")', { id: '1', name: 'old' }, 'new')).toBe('tag:new )')
    expect(renameTagInQuery('tag:old', { id: '1', name: 'old' }, 'x(y')).toBe('tag:x(y')
  })

  it('preserves a standalone minus and renamed tags at group boundaries', () => {
    expect(searchPlan('(apple -) OR pear').branches).toEqual([
      [any('apple'), any('-')],
      [any('pear')],
    ])
    const tag = { id: '0190a000-0000-7000-8000-000000000001', name: 'old' }
    const renamed = renameTagInQuery('tag:old OR tag:other', tag, `a"')z`)
    expect(renamed).toBe(`tagId:${tag.id} OR tag:other`)
    expect(searchPlan(renamed).branches).toHaveLength(2)
  })

  it('bounds expansion and falls back to literal terms without running partial groups', () => {
    expect(searchPlan('(a OR b OR c) (d OR e) (f OR g)').branches).toHaveLength(12)
    const wide = searchPlan('(a OR b) (c OR d) (e OR f) (g OR h)')
    expect(wide.branches).toHaveLength(1)
    expect(wide.branches[0]).toContainEqual(any('OR'))
    expect(searchPlan('('.repeat(10000) + 'a OR b' + ')'.repeat(10000)).branches).toHaveLength(1)
  })

  it('keeps quoted operators and incomplete groups literal', async () => {
    const { notes } = setup()
    await note(notes, 'One', 'tea OR coffee')
    await note(notes, 'Two', 'tea')
    expect(await titles(notes, '"tea OR coffee"')).toEqual(['One'])
    expect(await titles(notes, 'tea OR')).toEqual(['One'])
    expect(parseSearch('tea (milk OR sugar')).toEqual([
      any('tea'),
      any('(milk'),
      any('OR'),
      any('sugar'),
    ])
    expect(parseSearch('a (b OR c)')).toEqual([any('a'), any('b'), any('c')])
    expect(parseSearch('title:OR "OR"')).toEqual([
      { field: 'title', value: 'OR', negate: false },
      any('OR'),
    ])
  })

  it('finds English and Chinese substrings in titles and bodies', async () => {
    const { notes } = setup()
    await note(notes, 'Relay design', 'WebSocket hibernation and backoff')
    await note(notes, SYNC_PLAN, `Yjs ${SYNC} notes`)
    await note(notes, 'Groceries', 'apples')
    expect(await titles(notes, 'hibernat')).toEqual(['Relay design'])
    expect(await titles(notes, 'RELAY')).toEqual(['Relay design'])
    expect(await titles(notes, SYNC_PLAN)).toEqual([SYNC_PLAN])
    // Two characters: below the trigram length, still found.
    expect(await titles(notes, SYNC)).toEqual([SYNC_PLAN])
    expect(await titles(notes, 'ap')).toEqual(['Groceries'])
  })

  it('needs every term to match, and matches quoted phrases exactly', async () => {
    const { notes } = setup()
    await note(notes, 'A', 'offline merge with Yjs')
    await note(notes, 'B', 'merge offline later')
    expect(await titles(notes, 'offline merge')).toEqual(['A', 'B'])
    expect(await titles(notes, '"offline merge"')).toEqual(['A'])
    expect(await titles(notes, 'offline yjs')).toEqual(['A'])
  })

  it('treats FTS syntax in the query as plain text', async () => {
    const { notes } = setup()
    await note(notes, 'Ops', 'use AND OR NOT carefully; a*b and "quotes" title:x')
    expect(await titles(notes, 'AND OR')).toEqual(['Ops'])
    expect(await titles(notes, 'a*b')).toEqual(['Ops'])
    expect(await titles(notes, '"quotes"')).toEqual(['Ops'])
    expect(await titles(notes, 'body:"NOT care"')).toEqual(['Ops'])
    expect((await notes.search('NEAR(')).found).toEqual([])
    expect((await notes.search('title:NEAR( body:"x" -"{a b}"')).found).toEqual([])
  })

  it('stays in step with edits, the trash, restores and purges', async () => {
    const { notes } = setup()
    const id = await note(notes, 'Draft', 'first words')
    expect(await titles(notes, 'first')).toEqual(['Draft'])

    await notes.setTitle(id, 'Final')
    await notes.flush()
    expect(await titles(notes, 'Draft')).toEqual([])
    expect(await titles(notes, 'Final')).toEqual(['Final'])

    await notes.trash(id)
    expect(await titles(notes, 'first')).toEqual([])
    await notes.restore(id)
    expect(await titles(notes, 'first')).toEqual(['Final'])
    await notes.trash(id)
    await notes.purge(id)
    expect(await titles(notes, 'first')).toEqual([])
  })

  it('sees edits that are not saved yet', async () => {
    const { notes } = setup()
    const id = await notes.create('Draft')
    const doc = new Y.Doc()
    Y.applyUpdate(doc, (await notes.open(id)).state)
    const before = Y.encodeStateVector(doc)
    doc.getText(BODY).insert(0, 'first words')
    // Applied but not saved: the save waits for typing to pause.
    await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
    expect(await titles(notes, 'first')).toEqual(['Draft'])
  })

  it('returns nothing for an empty query', async () => {
    const { notes } = setup()
    await note(notes, 'Any', 'thing')
    expect((await notes.search('   ')).found).toEqual([])
  })
})

describe('qualifiers combined with full-text search on SQLite', () => {
  async function world() {
    const s = setup()
    const work = await s.books.create('Work', null)
    const projects = await s.books.create('Projects', work)
    const weekly = await s.books.create('Weekly notes', null)
    const ids = {
      relay: await note(s.notes, 'Relay plan', 'hibernation plan for the relay', work),
      editor: await note(s.notes, 'Editor plan', 'a plan with Yjs and the relay', projects),
      week: await note(s.notes, 'Week 41', 'plan the week; relay later', weekly),
      loose: await note(s.notes, 'Loose plan', `a ${SYNC} plan in no notebook`, null),
    }
    const sync = await s.tags.addToNote(ids.relay, 'sync')
    await s.tags.addToNote(ids.editor, 'Sync')
    await s.tags.addToNote(ids.week, 'to read')
    await s.notes.setStatus(ids.relay, 'active')
    await s.notes.setStatus(ids.week, 'on_hold')
    await s.notes.setPinned(ids.editor, true)
    await s.notes.flush()
    return {
      ...s,
      books: { work, projects, weekly },
      tagIds: { sync },
      ids,
      bookService: s.books,
    }
  }

  it('narrows by notebook, including sub-notebooks, by name in any case', async () => {
    const { notes } = await world()
    expect(await titles(notes, 'plan book:work')).toEqual(['Editor plan', 'Relay plan'])
    expect(await titles(notes, 'plan book:Projects')).toEqual(['Editor plan'])
    expect(await titles(notes, 'book:"weekly NOTES"')).toEqual(['Week 41'])
    expect(await titles(notes, 'plan -book:Work')).toEqual(['Loose plan', 'Week 41'])
    expect(await titles(notes, 'plan book:Nowhere')).toEqual([])
    expect(await titles(notes, 'plan -book:Nowhere')).toHaveLength(4)
  })

  it('narrows by tag and status, by name or ID', async () => {
    const { notes } = await world()
    expect(await titles(notes, 'tag:SYNC')).toEqual(['Editor plan', 'Relay plan'])
    expect(await titles(notes, 'tag:"To Read" plan')).toEqual(['Week 41'])
    expect(await titles(notes, 'plan -tag:sync')).toEqual(['Loose plan', 'Week 41'])
    expect(await titles(notes, 'status:active')).toEqual(['Relay plan'])
    expect(await titles(notes, 'status:"On Hold"')).toEqual(['Week 41'])
    expect(await titles(notes, 'status:on_hold')).toEqual(['Week 41'])
    expect(await titles(notes, 'plan status:"no status"')).toEqual(['Editor plan', 'Loose plan'])
    expect(await titles(notes, 'plan -status:none')).toEqual(['Relay plan', 'Week 41'])
  })

  it('narrows by pinned state, and by notebook and tag ID', async () => {
    const { notes, books, tagIds } = await world()
    expect(await titles(notes, 'plan pinned:true')).toEqual(['Editor plan'])
    expect(await titles(notes, 'plan -pinned:false')).toEqual(['Editor plan'])
    expect(await titles(notes, 'plan pinned:no')).toEqual(['Loose plan', 'Relay plan', 'Week 41'])
    expect(await titles(notes, 'plan -pinned:true')).toEqual([
      'Loose plan',
      'Relay plan',
      'Week 41',
    ])
    expect(await titles(notes, 'plan pinned:true pinned:false')).toEqual([])
    expect(
      await titles(notes, 'plan pinned:false', {
        bookId: null,
        filter: { kind: 'pinned' },
      }),
    ).toEqual([])
    expect(await titles(notes, `bookId:${books.work}`)).toEqual(['Editor plan', 'Relay plan'])
    expect(await titles(notes, `plan -bookId:${books.work}`)).toEqual(['Loose plan', 'Week 41'])
    expect(await titles(notes, `tagId:${tagIds.sync} pinned:false`)).toEqual(['Relay plan'])
  })

  it('looks in the title or the body only, and excludes words and phrases', async () => {
    const { notes } = await world()
    expect(await titles(notes, 'title:relay')).toEqual(['Relay plan'])
    expect(await titles(notes, 'body:relay')).toEqual(['Editor plan', 'Relay plan', 'Week 41'])
    expect(await titles(notes, 'relay -title:relay')).toEqual(['Editor plan', 'Week 41'])
    expect(await titles(notes, 'plan -yjs')).toEqual(['Loose plan', 'Relay plan', 'Week 41'])
    expect(await titles(notes, 'plan -"relay later"')).toEqual([
      'Editor plan',
      'Loose plan',
      'Relay plan',
    ])
    expect(await titles(notes, `title:41 -${SYNC}`)).toEqual(['Week 41'])
    expect(await titles(notes, `plan -body:${SYNC}`)).toHaveLength(3)
    expect(await titles(notes, `body:${SYNC}`)).toEqual(['Loose plan'])
  })

  it('combines everything', async () => {
    const { notes } = await world()
    expect(await titles(notes, 'book:Work tag:sync -status:active body:"plan with"')).toEqual([
      'Editor plan',
    ])
    expect(await titles(notes, 'plan book:Work status:active status:on_hold')).toEqual([])
    expect(await titles(notes, '-relay')).toEqual(['Loose plan'])
  })

  it('searches within the current view: a notebook, a filter, or both', async () => {
    const { notes, books } = await world()
    expect(await titles(notes, 'plan', { bookId: books.work, filter: null })).toEqual([
      'Editor plan',
      'Relay plan',
    ])
    expect(await titles(notes, 'plan', { bookId: null, filter: { kind: 'pinned' } })).toEqual([
      'Editor plan',
    ])
    expect(
      await titles(notes, 'relay', {
        bookId: null,
        filter: { kind: 'status', status: 'on_hold' },
      }),
    ).toEqual(['Week 41'])
    const tagId = (await notes.list()).find((n) => n.title === 'Relay plan')!.tagIds[0]!
    expect(
      await titles(notes, 'plan', {
        bookId: books.work,
        filter: { kind: 'tag', tagId },
      }),
    ).toEqual(['Editor plan', 'Relay plan'])
    expect(
      await titles(notes, 'plan -book:Projects', {
        bookId: books.work,
        filter: null,
      }),
    ).toEqual(['Relay plan'])
  })

  it('finds tasks by state without a keyword and follows live checkbox edits', async () => {
    const { notes } = setup()
    const a = await note(notes, 'A', '🚢\n- [ ] Review\n- [x] Ship')
    await note(notes, 'B', '- [X] Done')
    await note(notes, 'C', '~~~\n- [ ] code\n~~~\n0 1 *')
    expect(await titles(notes, 'has:task')).toEqual(['A', 'B'])
    expect(await titles(notes, 'has:done')).toEqual(['A', 'B'])
    expect(await titles(notes, 'has:todo -has:done')).toEqual([])
    expect(await titles(notes, '-has:todo')).toEqual(['B', 'C'])
    expect((await notes.search('has:TODO')).found).toMatchObject([
      { id: a, excerpt: 'Review', task: { at: 6, checked: false } },
    ])
    expect(await titles(notes, 'task:*')).toEqual([])
    expect(parseSearch('has:other')).toEqual([any('has:other')])
    await notes.setBody(a, '🚢\n- [x] Review\n- [x] Ship')
    expect(await titles(notes, 'has:todo')).toEqual([])
    expect(await titles(notes, 'has:done -title:B')).toEqual(['A'])
  })

  it('matches typed properties and their last key, with scope, alternatives and exclusions', async () => {
    const { notes, books } = setup()
    const book = await books.create('Allowed', null)
    const body =
      '---\ntitle: 🚢\nx: 1\nx: 2\nready: false\nowner: [A, Bo]\nstart date: 2026-01-01\nempty:\n---\n- [ ] Plan'
    const id = await note(notes, 'One', body, book)
    await note(notes, 'Two', '---\nx: 2\n---\n')
    await note(notes, 'Three', 'x: 2\n')
    const found = await notes.search('property:x=2 task-todo:plan')
    expect(found.found).toMatchObject([
      { id, property: { key: 'x', at: body.lastIndexOf('x:') }, task: { checked: false } },
    ])
    expect(await titles(notes, 'property:ready=false property:owner=Bo property:empty')).toEqual([
      'One',
    ])
    expect(await titles(notes, 'property:"start date=2026-01-01" OR title:Three')).toEqual([
      'One',
      'Three',
    ])
    expect(await titles(notes, 'property:x -property:owner')).toEqual(['Two'])
    expect(await titles(notes, '-property:x')).toEqual(['Three'])
    expect(await titles(notes, 'property:x=1 OR property:title')).toEqual([])
    expect(await titles(notes, 'property:x', { bookId: book, filter: null })).toEqual(['One'])
    await notes.setBody(id, '---\nx: 3\n---')
    expect(await titles(notes, 'property:x=2')).toEqual(['Two'])
    expect(parseSearch('property:=bad')).toEqual([any('property:=bad')])
  })

  it('drops a source changed between reading its properties and checking the revision', async () => {
    const { notes, storage } = setup()
    const id = await note(notes, 'Plan', '---\nx: old\n---')
    const heads = storage.getHeads.bind(storage)
    storage.getHeads = async (ids) => {
      const result = await heads(ids)
      await notes.setBody(id, '---\nx: new\n---')
      await notes.flush()
      return result
    }
    expect(await titles(notes, 'property:x=old')).toEqual([])
    storage.getHeads = heads
    expect(await titles(notes, 'property:x=new')).toEqual(['Plan'])
  })

  it('applies qualifiers before the result limit, so no match is dropped', async () => {
    const { notes, storage, books } = await world()
    // More notes than the limit match "plan"; only the qualifier tells them apart.
    const insert = storage.db.transaction(() => {
      for (let i = 0; i < SEARCH_LIMIT + 50; i += 1) {
        storage.db
          .prepare(
            `INSERT INTO notes (id, title, title_hlc, body_md, ydoc, book_id, book_hlc,
               status, status_hlc, pinned, pinned_hlc, created_at, updated_at)
             VALUES (?, ?, 'h', 'plan plan plan', x'00', NULL, '', 'none', '', 0, '', 1, ?)`,
          )
          .run(`0192a6f0-0000-7000-8000-${String(i).padStart(12, '0')}`, `Filler ${i}`, 10 ** 13)
      }
    })
    insert()
    const oldest = await note(notes, 'Rare', '---\npriority: high\n---\nplan')
    expect((await notes.search('property:priority=high')).found.map((n) => n.id)).toEqual([oldest])
    expect((await notes.search('plan property:priority=high')).found.map((n) => n.id)).toEqual([
      oldest,
    ])
    expect((await notes.search('-property:priority')).capped).toBe(true)
    const capped = await notes.search('plan')
    expect(capped.found).toHaveLength(SEARCH_LIMIT)
    expect(capped.capped).toBe(true)
    const combined = await notes.search('title:Filler OR book:Work')
    expect(combined.capped).toBe(true)
    expect(new Set(combined.found.map((n) => n.id)).size).toBe(SEARCH_LIMIT)
    const work = await notes.search('book:Work')
    expect(combined.found[1]?.id).toBe(work.found[0]?.id)
    expect(combined.found[3]?.id).toBe(work.found[1]?.id)
    expect((await notes.search('plan book:Work')).capped).toBe(false)
    expect(await titles(notes, 'plan book:Work')).toEqual(['Editor plan', 'Relay plan'])
    expect(await titles(notes, 'plan', { bookId: books.weekly, filter: null })).toEqual(['Week 41'])
    expect(await titles(notes, 'plan tag:sync -status:active')).toEqual(['Editor plan'])
  })

  it('returns an excerpt around the first word found in the body', async () => {
    const { notes } = setup()
    const long = `${'lorem ipsum '.repeat(20)}the hibernation\n\n  plan ${'dolor '.repeat(40)}`
    await note(notes, 'Long', long)
    await note(notes, 'Short', 'one\nrelay   here')
    await note(notes, 'Title only', 'nothing relevant')
    const [hit] = (await notes.search('hibernation')).found
    expect(hit?.excerpt).toMatch(/^\u2026.*ipsum the hibernation plan dolor/)
    expect([...(hit?.excerpt ?? '')].length).toBeLessThanOrEqual(161)
    expect((await notes.search('relay')).found[0]?.excerpt).toBe('one relay here')
    await note(notes, 'German', 'Kein \u00c4rger im Team')
    expect((await notes.search('\u00e4rger')).found[0]?.excerpt).toBe('Kein \u00c4rger im Team')
    expect((await notes.search('title:only')).found[0]?.excerpt).toBeUndefined()
    expect((await notes.search('only')).found[0]?.excerpt).toBeUndefined()
  })
})

describe('the phone search syntax on SQLite', () => {
  async function world() {
    const s = setup()
    const work = await s.books.create('Work', null)
    const projects = await s.books.create('Projects', work)
    const weekly = await s.books.create('Weekly notes', null)
    const ids = {
      relay: await note(s.notes, 'Relay plan', 'hibernation plan for the relay', work),
      editor: await note(s.notes, 'Editor plan', 'use #include and a #1234 ticket', projects),
      week: await note(s.notes, 'Week 41', 'plan the week; #sync tag spelled out', weekly),
    }
    await s.tags.addToNote(ids.relay, 'sync')
    await s.tags.addToNote(ids.week, 'to read')
    await s.notes.setStatus(ids.relay, 'active')
    await s.notes.setStatus(ids.week, 'on_hold')
    await s.notes.flush()
    return s
  }

  it('reads is: as status:, with the same names and exclusion', async () => {
    const { notes } = await world()
    expect(await titles(notes, 'is:active')).toEqual(await titles(notes, 'status:active'))
    expect(await titles(notes, 'is:active')).toEqual(['Relay plan'])
    expect(await titles(notes, 'IS:"On Hold"')).toEqual(['Week 41'])
    expect(await titles(notes, 'plan -is:active')).toEqual(['Editor plan', 'Week 41'])
    expect(parseSearch('is:maybe')).toEqual([any('is:maybe')])
  })

  it('reads in: as book:, sub-notebooks included', async () => {
    const { notes } = await world()
    expect(await titles(notes, 'in:work')).toEqual(['Editor plan', 'Relay plan'])
    expect(await titles(notes, 'in:Projects')).toEqual(['Editor plan'])
    expect(await titles(notes, 'in:"weekly NOTES"')).toEqual(['Week 41'])
    expect(await titles(notes, 'plan -in:Work')).toEqual(['Week 41'])
    expect(await titles(notes, 'in:Nowhere')).toEqual([])
    expect(parseSearch('in:')).toEqual([any('in:')])
  })

  it('reads #x as the tag when one has that name', async () => {
    const { notes } = await world()
    expect(await titles(notes, '#SYNC')).toEqual(['Relay plan'])
    expect(await titles(notes, '#"to read"')).toEqual(['Week 41'])
    expect(await titles(notes, 'plan -#sync')).toEqual(['Editor plan', 'Week 41'])
    expect(await titles(notes, '#sync hibernation')).toEqual(['Relay plan'])
  })

  it('searches #x as text when no tag has that name', async () => {
    const { notes } = await world()
    expect(await titles(notes, '#include')).toEqual(['Editor plan'])
    expect(await titles(notes, '#1234')).toEqual(['Editor plan'])
    expect(await titles(notes, 'plan -#include')).toEqual(['Relay plan', 'Week 41'])
    expect((await notes.search('#include')).found[0]?.excerpt).toContain('#include')
    expect(await titles(notes, '#nothing')).toEqual([])
  })

  it('searches #x as text once its tag is gone', async () => {
    const { notes, tags } = await world()
    const sync = (await tags.list()).find((t) => t.name === 'sync')!
    await tags.remove(sync.id)
    expect(await titles(notes, '#sync')).toEqual(['Week 41'])
  })

  it('searches a quoted "#x" and a lone # as text, whatever tags exist', async () => {
    const { notes } = await world()
    expect(await titles(notes, '"#sync"')).toEqual(['Week 41'])
    expect(parseSearch('#')).toEqual([any('#')])
    expect(parseSearch('# plan')).toEqual([any('#'), any('plan')])
    expect(parseSearch('#""')).toEqual([any('#""')])
    expect(parseSearch('a#b')).toEqual([any('a#b')])
  })

  it('keeps a long #word within the limit of a text term', () => {
    const long = '#' + 'x'.repeat(150)
    const query = resolveSearch(parseSearch(long), { books: [], tags: [] })!
    expect([...query.text[0]!.value]).toHaveLength(MAX_TERM_CHARS)
    expect(query.text[0]!.value.startsWith('#x')).toBe(true)
  })

  it('marks #x in the text only when it was searched as text', () => {
    const sync = { id: 't', name: 'sync', deletedAt: null } as TagRecord
    const text = 'see #include and #sync'
    const marked = (query: string, tags: TagRecord[]) => {
      const terms = highlightTerms(parseSearch(query), tags)
      return matchSegments(text, searchPattern(terms.body))
        .filter((s) => s.match)
        .map((s) => s.text)
    }
    expect(marked('#include', [sync])).toEqual(['#include'])
    expect(marked('#sync', [sync])).toEqual([])
    expect(marked('#sync', [])).toEqual(['#sync'])
    expect(marked('-#include', [])).toEqual([])
    expect(marked('is:active in:Work', [])).toEqual([])
  })

  it('quotes a value only when the parser needs it', () => {
    expect(searchValue('Work')).toBe('Work')
    expect(searchValue('Weekly notes')).toBe('"Weekly notes"')
    expect(searchValue('"odd" one')).toBe(`'"odd" one'`)
    for (const name of ['Work', 'Weekly notes', '"odd" one', "don't stop", 'a"b'])
      expect(parseSearch(`in:${searchValue(name)}`)).toEqual([
        { field: 'book', value: name, negate: false },
      ])
  })

  it('names a tag or notebook in a query when the name parses back whole', () => {
    const id = '0190a000-0000-7000-8000-000000000001'
    expect(tagQuery({ id, name: 'Work' })).toBe('#Work')
    expect(tagQuery({ id, name: 'Weekly notes' })).toBe('#"Weekly notes"')
    expect(tagQuery({ id, name: `it's "big"` })).toBe(`#'it's "big"'`)
    expect(bookQuery({ id, name: 'Weekly notes' })).toBe('in:"Weekly notes"')
  })

  it('spells a tag: clause that parses back to the tag, or its ID', () => {
    const id = '0190a000-0000-7000-8000-000000000001'
    for (const name of ['Work', 'Weekly notes', 'Q&A "draft"', "'quoted'", `it's "big"`]) {
      const clause = tagClause({ id, name })
      expect(clause.startsWith('tag:')).toBe(true)
      expect(parseSearch(clause)).toEqual([{ field: 'tag', value: name, negate: false }])
    }
    expect(tagClause({ id, name: `Clients' "urgent"` })).toBe(`tagId:${id}`)
  })

  it('falls back to the ID for a name no quoting can hold', () => {
    const id = '0190a000-0000-7000-8000-000000000001'
    const name = `Clients' "urgent"`
    expect(parseSearch(`in:${searchValue(name)}`)).not.toEqual([
      { field: 'book', value: name, negate: false },
    ])
    expect(tagQuery({ id, name })).toBe(`tagId:${id}`)
    expect(bookQuery({ id, name })).toBe(`bookId:${id}`)
  })

  it.each([
    'Work',
    'Weekly notes',
    '"odd" one',
    "don't stop",
    `Clients' "urgent"`,
    `"both' kinds`,
    `one' "two' three"`,
  ])('finds the notes of a chip for %s, with more typed after it', async (name) => {
    const { notes, books, tags } = setup()
    const book = await books.create(name, null)
    const inBook = await note(notes, 'In the book', 'plain', book)
    const tagged = await note(notes, 'Tagged', 'plain')
    await note(notes, 'Other', 'plain')
    await tags.addToNote(tagged, name)
    const tag = (await tags.list()).find((t) => t.name === name)!
    expect(inBook).toBeTruthy()
    expect(await titles(notes, tagQuery(tag))).toEqual(['Tagged'])
    expect(await titles(notes, bookQuery({ id: book, name }))).toEqual(['In the book'])
    expect(await titles(notes, `${tagQuery(tag)} plain`)).toEqual(['Tagged'])
    expect(await titles(notes, `${bookQuery({ id: book, name })} plain`)).toEqual(['In the book'])
  })

  it('parses conjunctive task groups without OR and protects ) before unfinished range groups', () => {
    expect(searchPlan('task-todo:(alpha beta)').branches).toEqual([
      [
        { field: 'task-todo', value: 'alpha', negate: false },
        { field: 'task-todo', value: 'beta', negate: false },
      ],
    ])
    expect(searchPlan('task:(alpha -beta)').branches).toEqual([
      [
        { field: 'task', value: 'alpha', negate: false },
        { field: 'task', value: 'beta', negate: true },
      ],
    ])
    const pinned = pinTagNames('#"foo)" line:(a', [{ id: '1', name: 'foo)' }])
    expect(pinned).toBe('tag:"foo)" line:(a')
  })
})
