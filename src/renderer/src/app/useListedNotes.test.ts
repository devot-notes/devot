// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { BookRecord, NoteSummary } from '../../../core'
import { filterNotes, noteGroups, type NoteFilter } from '../../../core/tags'
import { useCountedNotes, useNoteGroups } from './useListedNotes'
import { retitled, withSummaries, withWrites } from '../listUpdates'
import { applyOrder, type ListOrder } from '../noteSort'
import { collected } from '../../../../tests/support/collected'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'

afterEach(unmountAll)

const summaries = (n: number): NoteSummary[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `0192a6f0-0000-7000-8000-${String(i).padStart(12, '0')}`,
    title: `Note ${i}`,
    createdAt: i,
    updatedAt: i,
    bodyVersion: 0,
    bookId: null,
    status: 'none',
    pinned: i % 11 === 0,
    tagIds: [],
  }))

const ORDER: ListOrder = { key: 'updated', direction: 'desc' }
const grouped = (notes: NoteSummary[]) => useNoteGroups(notes, [], null, null, ORDER, ['en'])

describe('the note lists of earlier saves', () => {
  it('are let go once the window lists newer ones', async () => {
    let notes = summaries(500)
    const hook = renderHook(grouped, { props: notes })
    const earlier: WeakRef<object>[] = []
    const id = notes[3]!.id
    for (let save = 1; save <= 30; save += 1) {
      notes = withWrites(notes, new Map([[id, 1_000 + save]]))
      notes = withSummaries(notes, [{ ...notes.find((n) => n.id === id)!, bodyVersion: save }])
      notes = retitled(notes, id, `Saved ${save}`)
      hook.rerender(notes)
      // React keeps the render before the last as well.
      if (save < 29) earlier.push(new WeakRef(notes), new WeakRef(hook.current))
    }
    expect(hook.current.others[0]?.title).toBe('Saved 30')
    expect(await collected(earlier)).toBe(true)
  })
})

it('moves notes across pinned, tagged and status groups without re-sorting a large library', () => {
  let reads = 0
  const notes = summaries(50_000).map((n, i): NoteSummary => ({
    ...n,
    status: i === 1 ? 'none' : 'active',
    get title() {
      reads++
      return n.title
    },
  }))
  const books: never[] = []
  const locale = ['en']
  const by = { kind: 'status', status: 'active' } as const
  const order = { key: 'title', direction: 'asc' } as const
  const hook = renderHook(
    (list: NoteSummary[]) => useNoteGroups(list, books, null, by, order, locale),
    { props: notes },
  )
  const next = [...notes]
  next[0] = { ...notes[0]!, status: 'none' }
  next[1] = { ...notes[1]!, status: 'active', pinned: true }
  next[2] = { ...notes[2]!, tagIds: ['tag'], pinned: true }
  next[11] = { ...notes[11]!, pinned: false }
  reads = 0
  hook.rerender(next)
  expect(reads).toBeLessThan(300)
  expect(hook.current.pinned.slice(0, 2)).toEqual([next[1], next[2]])
  expect(hook.current.others).toContain(next[11])
  expect(hook.current.others).not.toContain(next[2])
  expect(hook.current.pinned).not.toContain(next[0])
})

it('reuses a previously ordered filter when revisited and drops its result when notes change', () => {
  const books: never[] = []
  const locale = ['en']
  const notes = summaries(300)
  const hook = renderHook(
    ({ list, tagId }: { list: NoteSummary[]; tagId: string }) =>
      useNoteGroups(list, books, null, { kind: 'tag', tagId }, ORDER, locale),
    { props: { list: notes, tagId: 'one' } },
  )
  const empty = hook.current
  hook.rerender({ list: notes, tagId: 'other' })
  expect(hook.current).not.toBe(empty)
  hook.rerender({ list: notes, tagId: 'one' })
  expect(hook.current).toBe(empty)
  const added = { ...notes[0]!, tagIds: ['one'] }
  hook.rerender({ list: [added, ...notes.slice(1)], tagId: 'one' })
  expect(hook.current.pinned).toEqual([added])
})

it('replays repeated edits on a revisited title sort without re-reading unrelated titles', () => {
  const books: never[] = []
  const locales = ['en']
  const order = { key: 'title', direction: 'asc' } as const
  const active = { kind: 'status', status: 'active' } as const
  let reads = 0
  let notes = summaries(10_000).map((item): NoteSummary => ({
    ...item,
    status: 'active',
    get title() {
      reads++
      return item.title
    },
  }))
  const hook = renderHook(
    ({ list, all }: { list: NoteSummary[]; all: boolean }) =>
      useNoteGroups(list, books, null, all ? null : active, order, locales),
    { props: { list: notes, all: true }, strict: true },
  )
  hook.rerender({ list: notes, all: false })
  for (let i = 0; i < 6; i++) {
    notes = retitled(notes, notes[1]!.id, 'A renamed ' + i)
    hook.rerender({ list: notes, all: false })
  }
  notes = withSummaries(notes, [{ ...notes[2]!, pinned: true, status: 'none' }])
  hook.rerender({ list: notes, all: false })
  expect(hook.current.pinned).not.toContain(notes[2])
  reads = 0
  hook.rerender({ list: notes, all: true })
  expect(reads).toBeLessThan(300)
  expect(hook.current.others[0]).toBe(notes[1])
  expect(hook.current.pinned).toContain(notes[2])
  expect(hook.current.others).not.toContain(notes[2])
})

it('drops an inactive view once its pending edits reach the bound and frees the old rows', async () => {
  const books: never[] = []
  const locales = ['en']
  const pinned = { kind: 'pinned' } as const
  let notes = summaries(300)
  const hook = renderHook(
    ({ list, all }: { list: NoteSummary[]; all: boolean }) =>
      useNoteGroups(list, books, null, all ? null : pinned, ORDER, locales),
    { props: { list: notes, all: true } },
  )
  notes = retitled(notes, notes[2]!.id, 'Start')
  hook.rerender({ list: notes, all: true })
  const earlier = [new WeakRef(hook.current), new WeakRef(notes)]
  hook.rerender({ list: notes, all: false })
  for (let i = 0; i < 65; i++) {
    notes = retitled(notes, notes[i]!.id, 'Changed ' + i)
    hook.rerender({ list: notes, all: false })
  }
  expect(await collected(earlier)).toBe(true)
  hook.rerender({ list: notes, all: true })
  expect(hook.current.others.find((n) => n.id === notes[1]!.id)).toBe(notes[1])
})

it('never reuses stale membership across workspace moves, filters, book changes or reorder', () => {
  const locale = ['en']
  const template = (id: string, parentId: string | null) =>
    ({ id, parentId, name: id, deletedAt: null }) as BookRecord
  let books = [template('parent', null), template('child', 'parent'), template('outside', null)]
  let list = summaries(96).map((item, i): NoteSummary => ({
    ...item,
    bookId: i % 2 ? 'parent' : 'child',
    tagIds: i % 3 ? ['tag'] : [],
  }))
  type Choice = { bookId: string | null; by: NoteFilter | null; sort: ListOrder }
  const choices: Choice[] = [
    { bookId: 'parent', by: null, sort: { key: 'title', direction: 'asc' } },
    { bookId: 'child', by: { kind: 'tag', tagId: 'tag' }, sort: ORDER },
    {
      bookId: 'outside',
      by: { kind: 'status', status: 'active' },
      sort: { key: 'title', direction: 'desc' },
    },
    { bookId: null, by: { kind: 'pinned' }, sort: 'relevance' },
    { bookId: null, by: null, sort: 'relevance' },
  ]
  const hook = renderHook(
    ({ bookId, by, sort }: Choice) => useNoteGroups(list, books, bookId, by, sort, locale),
    { props: choices[0]! },
  )
  const verify = (choice: Choice) => {
    hook.rerender(choice)
    const expected = noteGroups(applyOrder(filterNotes(list, books, choice), choice.sort, locale))
    expect(hook.current).toEqual(expected)
  }
  for (const choice of choices) verify(choice)
  for (let pass = 0; pass < 48; pass++) {
    const i = (pass * 17) % list.length
    list = list.slice()
    const row = list[i]!
    list[i] = {
      ...row,
      bookId: pass % 3 ? 'outside' : 'child',
      title: 'Moved ' + pass,
      pinned: !row.pinned,
      status: 'active',
      tagIds: row.tagIds.length ? [] : ['tag'],
      updatedAt: 200 + pass,
    }
    if (pass === 11) books = [books[0]!, template('child', 'outside'), books[2]!]
    if (pass === 20) list.reverse()
    if (pass === 31) list.pop()
    verify(choices[pass % choices.length]!)
  }
  for (const choice of choices) verify(choice)
  for (const pick of [list[1]!, list[2]!])
    verify({
      bookId: null,
      by: { kind: 'agent', writer: 'one', noteIds: new Set([pick.id]) },
      sort: ORDER,
    })
})

it('filters an existing order for nested and leaf notebooks without comparing titles again', () => {
  const locale = ['en']
  const books = [
    { id: 'root', name: 'Root', parentId: null, deletedAt: null },
    { id: 'child', name: 'Child', parentId: 'root', deletedAt: null },
    { id: 'outside', name: 'Outside', parentId: null, deletedAt: null },
  ] as BookRecord[]
  const order = { key: 'title', direction: 'asc' } as const
  let reads = 0
  const notes = summaries(2_000).map((item, i): NoteSummary => ({
    ...item,
    bookId: i % 5 ? 'child' : 'outside',
    tagIds: i % 3 ? ['tag'] : [],
    get title() {
      reads++
      return item.title
    },
  }))
  type Filter = { bookId: string | null; by: NoteFilter | null }
  const hook = renderHook(
    ({ bookId, by }: Filter) => useNoteGroups(notes, books, bookId, by, order, locale),
    { props: { bookId: null, by: null } as Filter },
  )
  const tag = { kind: 'tag', tagId: 'tag' } as const
  for (const option of [
    { bookId: null, by: tag },
    { bookId: 'root', by: null },
    { bookId: 'root', by: tag },
    { bookId: 'child', by: tag },
    { bookId: 'outside', by: null },
  ]) {
    reads = 0
    hook.rerender(option)
    expect(reads).toBe(0)
    expect(hook.current).toEqual(
      noteGroups(applyOrder(filterNotes(notes, books, option), order, locale)),
    )
  }
})

it.each(['asc', 'desc'] as const)(
  'reverses a cold title direction from %s, including untitled and collating ties',
  (direction) => {
    const books: BookRecord[] = []
    const locale = ['en']
    let reads = 0
    const notes = summaries(3000).map((item, i): NoteSummary => ({
      ...item,
      get title() {
        reads++
        return i % 29 === 0 ? '' : (i % 3 ? 'R\u00e9sum\u00e9 ' : 'resume ') + ((i * 7919) % 1511)
      },
    }))
    const hook = renderHook(
      (order: ListOrder) => useNoteGroups(notes, books, null, null, order, locale),
      { props: { key: 'title', direction } as ListOrder },
    )
    reads = 0
    const reverse = { key: 'title', direction: direction === 'asc' ? 'desc' : 'asc' } as const
    hook.rerender(reverse)
    expect(reads).toBeLessThan(5 * notes.length)
    expect(hook.current).toEqual(noteGroups(applyOrder(notes, reverse, locale)))
  },
)

it('does not project from an inactive order awaiting an edit', () => {
  const books: BookRecord[] = []
  const locales = ['en']
  let notes = summaries(4)
  const hook = renderHook(
    (filter: NoteFilter | null) => useNoteGroups(notes, books, null, filter, ORDER, locales),
    { props: null as NoteFilter | null },
  )
  hook.rerender({ kind: 'pinned' })
  notes = withSummaries(notes, [{ ...notes[2]!, tagIds: ['new'] }])
  hook.rerender({ kind: 'pinned' })
  hook.rerender({ kind: 'tag', tagId: 'new' })
  expect(hook.current.others).toEqual([notes[2]])
})

it('does not scan the last edit again when the selection changes', () => {
  const notes = summaries(200)
  const hook = renderHook(useCountedNotes, { props: notes, strict: true })
  const renamed = retitled(notes, notes[120]!.id, 'New title')
  let reads = 0
  Object.defineProperty(renamed, 100, {
    get() {
      reads++
      return notes[100]
    },
  })
  hook.rerender(renamed)
  expect(hook.current).toBe(notes)
  reads = 0
  for (let i = 0; i < 10; i++) hook.rerender(renamed)
  expect(reads).toBe(0)
  const moved = withSummaries(renamed, [{ ...renamed[120]!, bookId: 'elsewhere' }])
  hook.rerender(moved)
  expect(hook.current).toBe(moved)
  hook.rerender(renamed)
  expect(hook.current).toBe(renamed)
})

it('keeps sorted views incremental when a refreshed row moves forward in storage order', () => {
  const books: BookRecord[] = []
  const locales = ['en']
  const title = { key: 'title', direction: 'asc' } as const
  let reads = 0
  let notes = summaries(5000).map((item) => ({
    ...item,
    get title() {
      reads++
      return item.title
    },
  }))
  const tag = { kind: 'tag', tagId: 'added' } as const
  type View = { order: ListOrder; filter?: NoteFilter }
  const hook = renderHook(
    ({ order, filter }: View) => useNoteGroups(notes, books, null, filter ?? null, order, locales),
    { props: { order: 'relevance' } as View },
  )
  hook.rerender({ order: title, filter: tag })
  hook.rerender({ order: title })
  const promoted = { ...notes.at(-1)!, title: 'A', pinned: true, tagIds: ['added'] }
  notes = [promoted, ...notes.slice(0, -1)]
  reads = 0
  hook.rerender({ order: title })
  expect(reads).toBeLessThan(100)
  expect(hook.current).toEqual(noteGroups(applyOrder(notes, title, locales)))
  hook.rerender({ order: title, filter: tag })
  expect(hook.current.pinned).toEqual([promoted])
  hook.rerender({ order: 'relevance' })
  expect(hook.current).toEqual(noteGroups(notes))
  const recent = { ...notes.at(-1)!, title: 'Another', pinned: false }
  notes = [recent, ...notes.slice(0, -1)]
  hook.rerender({ order: 'relevance' })
  expect(hook.current.others[0]).toBe(recent)
  hook.rerender({ order: title })
  expect(hook.current).toEqual(noteGroups(applyOrder(notes, title, locales)))
})
