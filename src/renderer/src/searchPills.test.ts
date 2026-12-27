import { describe, expect, it } from 'vitest'
import { expectWithinBudget } from '../../../tests/support/budget'
import { highlightTerms, MAX_SEARCH_TERMS, parseSearch, resolveSearch } from '../../core/search'
import { TEMPLATES_BOOK_ID } from '../../core/books'
import type { BookRecord, TagRecord } from '../../core/storage'
import {
  applySearchSuggestion,
  backspaceSearchPill,
  composeSearchValue,
  removeSearchPill,
  searchSuggestions,
  splitSearchPills,
} from './searchPills'

const book = (id: string, name: string): BookRecord => ({
  id,
  name,
  nameHlc: '1',
  parentId: null,
  parentHlc: '',
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  deletedHlc: null,
  aiAccess: false,
  aiAccessHlc: '',
  sortKey: id,
  sortKeyHlc: '',
  icon: null,
  iconColor: null,
  iconHlc: '',
})

const tag = (id: string, name: string): TagRecord => ({
  id,
  name,
  nameHlc: '1',
  color: null,
  colorHlc: '',
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  deletedHlc: null,
})

const BOOKS = [
  book(TEMPLATES_BOOK_ID, 'Templates'),
  book('b1', 'Work'),
  book('b2', 'Weekly notes'),
  book('b3', 'Recipes'),
]

const TAGS = [tag('t1', 'urgent'), tag('t2', 'project log'), tag('t3', 'reading')]

describe('splitSearchPills', () => {
  it('agrees with search on case, accents and canonical equivalents', () => {
    const tags = [tag('a', 'Cafe'), tag('b', 'Caf\u00e9'), tag('c', 'CAF\u00c9')]
    const query = '#cafe\u0301 #cafe #unlisted sync'
    expect(splitSearchPills(query, { tags }).pills.map((pill) => pill.value)).toEqual([
      'cafe\u0301',
      'cafe',
    ])
    const clauses = parseSearch(query)
    expect(resolveSearch(clauses, { tags, books: [] })?.sets.map((set) => set.ids)).toEqual([
      ['b', 'c'],
      ['a'],
    ])
    expect(highlightTerms(clauses, tags).body).toEqual(['#unlisted', 'sync'])
  })

  it('resolves typed filters and highlights across 10k tags within a frame', (context) => {
    const tags = Array.from({ length: 10_000 }, (_, i) => tag(String(i), 'Project' + i))
    const query = '#project9999 -tag:project9998 tag:project9997 #unknown sync editor'
    const times: number[] = []
    for (let i = 0; i < 7; i += 1) {
      const start = performance.now()
      const { pills } = splitSearchPills(query, { tags })
      const highlights = highlightTerms(parseSearch(query), tags)
      times.push(performance.now() - start)
      expect(pills).toHaveLength(3)
      expect(highlights.title).toEqual(['#unknown', 'sync', 'editor'])
    }
    expectWithinBudget(context, times.sort((a, b) => a - b)[3]!, 16)
  })

  it('keeps filters beyond the parser limit editable instead of rendering inactive pills', () => {
    const text = 'status:active '.repeat(2_000) + 'plan'
    const { pills, draft } = splitSearchPills(text)
    expect(pills).toHaveLength(MAX_SEARCH_TERMS)
    expect(draft.startsWith('status:active ')).toBe(true)
    expect(composeSearchValue(pills, draft)).toBe(text)
    expect(parseSearch(text)).toHaveLength(pills.length)
  })

  it('keeps an unspaced trailing qualifier in draft so saved searches keep their input value', () => {
    expect(splitSearchPills('status:active', { books: BOOKS, tags: TAGS })).toEqual({
      pills: [],
      draft: 'status:active',
    })
  })

  it('extracts leading whitespace-terminated filter qualifiers including negations and quotes', () => {
    const res = splitSearchPills('in:"Weekly notes" -tag:urgent is:on_hold pinned:true roadmap', {
      books: BOOKS,
      tags: TAGS,
    })
    expect(res.draft).toBe('roadmap')
    expect(res.pills.map((p) => [p.negate, p.key, p.value, p.raw])).toEqual([
      [false, 'in', 'Weekly notes', 'in:"Weekly notes"'],
      [true, 'tag', 'urgent', '-tag:urgent'],
      [false, 'is', 'on_hold', 'is:on_hold'],
      [false, 'pinned', 'true', 'pinned:true'],
    ])
  })

  it('keeps unclosed quotes and unknown hashtags in draft', () => {
    expect(splitSearchPills('in:"Weekly ', { books: BOOKS, tags: TAGS })).toEqual({
      pills: [],
      draft: 'in:"Weekly ',
    })
    expect(splitSearchPills('#include ', { books: BOOKS, tags: TAGS })).toEqual({
      pills: [],
      draft: '#include ',
    })
    const knownHash = splitSearchPills('#urgent -#reading ', { books: BOOKS, tags: TAGS })
    expect(knownHash.draft).toBe('')
    expect(knownHash.pills.map((p) => p.raw)).toEqual(['#urgent', '-#reading'])
  })

  it('handles removing individual pills and Backspace unwrap or removal cleanly', () => {
    const parsed = splitSearchPills('in:Work -tag:urgent roadmap', { books: BOOKS, tags: TAGS })
    expect(removeSearchPill('in:Work -tag:urgent roadmap', parsed.pills[0]!)).toBe(
      '-tag:urgent roadmap',
    )
    expect(removeSearchPill('in:Work -tag:urgent roadmap', parsed.pills[1]!)).toBe(
      'in:Work roadmap',
    )

    const emptyDraft = splitSearchPills('in:Work -tag:urgent ', { books: BOOKS, tags: TAGS })
    expect(backspaceSearchPill('in:Work -tag:urgent ', emptyDraft.pills, emptyDraft.draft)).toBe(
      'in:Work -tag:urgent',
    )
    expect(backspaceSearchPill('in:Work -tag:urgent roadmap', parsed.pills, parsed.draft)).toBe(
      'in:Work roadmap',
    )
    expect(composeSearchValue(parsed.pills, 'plan')).toBe('in:Work -tag:urgent plan')
  })
})

describe('searchSuggestions', () => {
  it('keeps exact names ahead of prefixes even beyond the first page', () => {
    const tags = Array.from({ length: 50 }, (_, i) => tag(String(i), 'Project' + i))
    tags.push(tag('exact', 'Project'))
    const { items } = searchSuggestions('#project', 8, { tags })
    expect(items).toHaveLength(20)
    expect(items.map((item) => item.label)).toEqual([
      'Project',
      ...tags.slice(0, 19).map((t) => t.name),
    ])
    const books = [
      book('first', 'Other Caf\u00e9'),
      book('next', 'Caf\u00e9 log'),
      book('last', 'Caf\u00e9'),
    ]
    const draft = 'in:cafe\u0301'
    expect(
      searchSuggestions(draft, draft.length, { books }).items.map((item) => item.label),
    ).toEqual(['Caf\u00e9', 'Caf\u00e9 log', 'Other Caf\u00e9'])
  })

  it('targets the picked notebook when two parents have a child by that name', () => {
    const a = '01950000-0000-7000-8000-000000000001'
    const b = '01950000-0000-7000-8000-000000000002'
    const books = [
      book('p', 'Clients'),
      book('q', 'Personal'),
      { ...book(a, 'Design'), parentId: 'p' },
      { ...book(b, 'design'), parentId: 'q' },
    ]
    const match = searchSuggestions('in:des', 6, { books })
    expect(match.items.map((item) => item.label)).toEqual(['Clients / Design', 'Personal / design'])
    const query = applySearchSuggestion([], 'in:des', match, match.items[1]!)
    expect(query).toBe(`bookId:${b} `)
    const context = { books, tags: [] }
    const sets = (text: string) => resolveSearch(parseSearch(text), context)?.sets[0]?.ids
    expect(sets(query)).toEqual([b])
    expect(sets('in:design ')).toEqual([a, b])
    const grouped = 'title:plan OR -book:des'
    const negative = searchSuggestions(grouped, grouped.length, { books })
    expect(applySearchSuggestion([], grouped, negative, negative.items[0]!)).toBe(
      `title:plan OR -bookId:${a}`,
    )
  })

  it('disambiguates siblings and ignores Templates in the notebook path', () => {
    const a = '01950000-0000-7000-8000-000000000001'
    const b = '01950000-0000-7000-8000-000000000002'
    const books = [book(TEMPLATES_BOOK_ID, 'Templates'), book(a, 'Work'), book(b, 'Work')]
    const { items } = searchSuggestions('book:Work', 9, { books })
    expect(new Set(items.map((item) => item.label)).size).toBe(2)
    expect(items.map((item) => item.clause)).toEqual([`bookId:${a}`, `bookId:${b}`])
    const hidden = splitSearchPills(`bookId:${TEMPLATES_BOOK_ID} `, { books })
    expect(hidden.pills[0]?.label).toBeUndefined()
    const scoped = [
      ...books.slice(0, 1),
      { ...book(a, 'Sketches'), parentId: TEMPLATES_BOOK_ID },
      { ...book(b, 'Loop'), parentId: b },
      { ...book('hidden', 'Archived'), deletedAt: 1 },
    ]
    const query = `bookId:${a} bookId:${b} `
    expect(splitSearchPills(query, { books: scoped }).pills.map((item) => item.label)).toEqual([
      'Sketches',
      'Loop',
    ])
    expect(searchSuggestions('in:', 3, { books: scoped }).items.map((item) => item.label)).toEqual([
      'Sketches',
      'Loop',
    ])
  })

  it('only offers notebook filters outside task-scoped groups', () => {
    const draft = 'task-todo:(book:W OR review) book:W'
    expect(searchSuggestions(draft, draft.indexOf('W') + 1, { books: BOOKS }).items).toEqual([])
    expect(searchSuggestions(draft, draft.length, { books: BOOKS }).items[0]?.clause).toBe(
      'book:Work',
    )
  })

  it('keeps alternatives editable and completes the filter in place', () => {
    const query = 'tag:urgent OR title:plan'
    expect(splitSearchPills(query, { tags: TAGS })).toEqual({ pills: [], draft: query })
    for (const draft of [
      'title:plan OR tag:urg',
      '(title:plan OR tag:urg)',
      '(title:plan OR tag:urg',
      '(tag:urg OR title:plan)',
      'title:plan OR -tag:urg',
    ]) {
      const match = searchSuggestions(draft, draft.indexOf('urg') + 3, { tags: TAGS })
      expect(match.items[0]?.clause).toBe(draft.includes('-tag') ? '-tag:urgent' : 'tag:urgent')
      expect(applySearchSuggestion([], draft, match, match.items[0]!)).toBe(
        draft.replace('urg', 'urgent'),
      )
    }
  })

  it('completes a quoted prefix without duplicating its suffix or swallowing adjacent filters', () => {
    const bookDraft = 'in:"Weekly notes'
    const bookMatch = searchSuggestions(bookDraft, 10, { books: BOOKS })
    expect(applySearchSuggestion([], bookDraft, bookMatch, bookMatch.items[0]!)).toBe(
      'in:"Weekly notes" ',
    )
    const draft = '(tag:"a"title:x OR y)'
    const match = searchSuggestions(draft, 8, { tags: [tag('3', 'a"b')] })
    expect(applySearchSuggestion([], draft, match, match.items[0]!)).toBe('(tag:a"b title:x OR y)')
  })

  it('preserves OR after a pending quote and separates single quotes in literal fallback', () => {
    for (const query of ["title:plan OR in:'Weekly n", "(in:'Weekly n OR tag:urgent)"]) {
      const found = searchSuggestions(query, query.indexOf('Weekly n') + 8, { books: BOOKS })
      expect(applySearchSuggestion([], query, found, found.items[0]!)).toBe(
        query.replace("'Weekly n", '"Weekly notes"'),
      )
    }
    const draft = "tag:'urg OR title:plan"
    const match = searchSuggestions(draft, 8, { tags: TAGS })
    expect(applySearchSuggestion([], draft, match, match.items[0]!)).toBe(
      'tag:urgent OR title:plan',
    )
    const unfinished = '(x OR tag:say) OR'
    const quoted = searchSuggestions(unfinished, 13, { tags: [tag('3', 'say "hi"')] })
    expect(applySearchSuggestion([], unfinished, quoted, quoted.items[0]!)).toBe(
      `(x OR tag:'say "hi"' ) OR`,
    )
  })

  it('uses the ID when a quote and closing parenthesis would break a group', () => {
    const id = '01950000-0000-7000-8000-000000000002'
    const draft = '(tag:a OR title:plan)'
    const match = searchSuggestions(draft, 6, { tags: [tag(id, `a"')z`)] })
    expect(applySearchSuggestion([], draft, match, match.items[0]!)).toBe(
      `(tagId:${id} OR title:plan)`,
    )
  })

  it('never splits a filter inside an escaped quote', () => {
    const draft = String.raw`tag:"say \" hello" roadmap`
    expect(splitSearchPills(draft)).toEqual({ pills: [], draft })
  })

  it('suggests notebooks (excluding Templates), quotes names with spaces, and supports - negation', () => {
    const all = searchSuggestions('in:', 3, { books: BOOKS, tags: TAGS })
    expect(all.items.map((s) => s.clause)).toEqual(['in:Work', 'in:"Weekly notes"', 'in:Recipes'])

    const filtered = searchSuggestions('-book:we', 8, { books: BOOKS, tags: TAGS })
    expect(filtered.items.map((s) => s.clause)).toEqual(['-book:"Weekly notes"'])

    const quoted = searchSuggestions('in:"week', 8, { books: BOOKS, tags: TAGS })
    expect(quoted.items.map((s) => s.clause)).toEqual(['in:"Weekly notes"'])
  })

  it('suggests tags for tag: and # qualifiers', () => {
    const byKey = searchSuggestions('tag:proj', 8, { books: BOOKS, tags: TAGS })
    expect(byKey.items.map((s) => s.clause)).toEqual(['tag:"project log"'])

    const byHash = searchSuggestions('-#u', 3, { books: BOOKS, tags: TAGS })
    expect(byHash.items.map((s) => s.clause)).toEqual(['-#urgent'])
  })

  it('suggests statuses and pinned values, and hoists accepted suggestions to pills', () => {
    const statuses = searchSuggestions('-is:', 4, {})
    expect(statuses.items.map((s) => s.clause)).toEqual([
      '-is:none',
      '-is:active',
      '-is:on_hold',
      '-is:completed',
      '-is:dropped',
    ])

    const hold = searchSuggestions('status:hold', 11, {})
    expect(hold.items.map((s) => s.clause)).toEqual(['status:on_hold'])

    const pinned = searchSuggestions('-pinned:t', 9, {})
    expect(pinned.items.map((s) => s.clause)).toEqual(['-pinned:true'])

    const ctx = searchSuggestions('roadmap in:we', 13, { books: BOOKS, tags: TAGS })
    expect(applySearchSuggestion([], 'roadmap in:we', ctx, ctx.items[0]!)).toBe(
      'in:"Weekly notes" roadmap',
    )

    const atStart = searchSuggestions('in:we', 5, { books: BOOKS, tags: TAGS })
    expect(applySearchSuggestion([], 'in:we', atStart, atStart.items[0]!)).toBe(
      'in:"Weekly notes" ',
    )
  })

  it('falls back to bookId/tagId when names contain both quotes, preserves tagId color, and matches core apostrophe rules', () => {
    const trickyBookId = '01950000-0000-7000-8000-000000000001'
    const trickyTagId = '01950000-0000-7000-8000-000000000002'
    const trickyBooks: BookRecord[] = [
      ...BOOKS,
      book(trickyBookId, 'Clients\' "urgent"'),
      book('01950000-0000-7000-8000-000000000003', "Don't stop"),
    ]
    const trickyTags: TagRecord[] = [
      ...TAGS,
      { ...tag(trickyTagId, 'Clients\' "urgent"'), color: 'red' },
    ]

    expect(searchSuggestions('in:cl', 5, { books: trickyBooks }).items[0]?.clause).toBe(
      `bookId:${trickyBookId}`,
    )
    expect(searchSuggestions('-in:cl', 6, { books: trickyBooks }).items[0]?.clause).toBe(
      `-bookId:${trickyBookId}`,
    )
    expect(searchSuggestions('tag:cl', 6, { tags: trickyTags }).items[0]?.clause).toBe(
      `tagId:${trickyTagId}`,
    )
    expect(searchSuggestions('-#cl', 4, { tags: trickyTags }).items[0]?.clause).toBe(
      `-tagId:${trickyTagId}`,
    )

    const idPill = splitSearchPills(`tagId:${trickyTagId} `, { tags: trickyTags })
    expect(idPill.pills).toHaveLength(1)
    expect(idPill.pills[0]?.tagColor).toBe('red')
    expect(idPill.pills[0]?.label).toBe(trickyTags.at(-1)?.name)

    expect(searchSuggestions("in:'don't s", 11, { books: trickyBooks }).items[0]?.label).toBe(
      "Don't stop",
    )

    const apostrophePrefix = searchSuggestions("'tis in:we", 10, { books: trickyBooks })
    expect(apostrophePrefix.start).toBe(5)
    expect(apostrophePrefix.end).toBe(10)
    expect(apostrophePrefix.items[0]?.clause).toBe('in:"Weekly notes"')
    expect(
      applySearchSuggestion([], "'tis in:we", apostrophePrefix, apostrophePrefix.items[0]!),
    ).toBe('in:"Weekly notes" \'tis')
  })

  it('keeps trailing OR and range groups intact when completing an unclosed double quote', () => {
    const withOr = searchSuggestions('in:"Weekly n OR tag:urgent', 12, { books: BOOKS, tags: TAGS })
    expect(withOr.items[0]?.clause).toBe('in:"Weekly notes"')
    expect(applySearchSuggestion([], 'in:"Weekly n OR tag:urgent', withOr, withOr.items[0]!)).toBe(
      'in:"Weekly notes" OR tag:urgent',
    )

    const inParens = searchSuggestions('(in:"Weekly n OR tag:urgent)', 13, {
      books: BOOKS,
      tags: TAGS,
    })
    expect(inParens.items[0]?.clause).toBe('in:"Weekly notes"')
    expect(
      applySearchSuggestion([], '(in:"Weekly n OR tag:urgent)', inParens, inParens.items[0]!),
    ).toBe('(in:"Weekly notes" OR tag:urgent)')

    const withRange = searchSuggestions('in:"Weekly n line:(red blue)', 12, {
      books: BOOKS,
      tags: TAGS,
    })
    expect(withRange.items[0]?.clause).toBe('in:"Weekly notes"')
    expect(
      applySearchSuggestion([], 'in:"Weekly n line:(red blue)', withRange, withRange.items[0]!),
    ).toBe('in:"Weekly notes" line:(red blue)')

    // Inside a conjunctive task group without OR, filter completions stay off.
    expect(
      searchSuggestions('task-todo:(review book:W', 24, { books: BOOKS, tags: TAGS }).items,
    ).toEqual([])
  })
})
