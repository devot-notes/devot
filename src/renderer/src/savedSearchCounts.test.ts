import { expect, it } from 'vitest'
import { countMatches } from '../../core/savedSearches'
import type { NoteSummary, NoteQuery } from '../../core/storage'
import { createSavedSearchCounter } from './savedSearchCounts'

const note = (i: number): NoteSummary => ({
  id: String(i),
  title: String(i),
  bookId: i % 2 === 0 ? 'one' : null,
  bodyVersion: 1,
  status: i % 3 === 0 ? 'active' : 'none',
  pinned: i % 5 === 0,
  tagIds: i % 7 === 0 ? ['t'] : [],
  updatedAt: 1,
  createdAt: 1,
})
const pinned: NoteQuery = { pinned: true, sets: [], text: [] }
const branch = (kind: 'book' | 'tag' | 'status', ...ids: string[]): NoteQuery => ({
  pinned: null,
  sets: [{ kind, ids, negate: false }],
  text: [],
})
const query = (id: string, ...resolved: NoteQuery[]) => ({ search: { id, name: id }, resolved })

it('counts a shared condition once and tests just the changed rows for local edits, additions and removals', () => {
  let reads = 0
  const notes = Array.from({ length: 50_000 }, (_, i) => ({
    ...note(i),
    get pinned() {
      reads++
      return i % 5 === 0
    },
  }))
  const queries = Array.from({ length: 100 }, (_, i) => query(String(i), { ...pinned }))
  const count = createSavedSearchCounter()
  const rows = count(notes, queries)
  expect(rows).toHaveLength(100)
  expect(rows[0]?.count).toBe(10_000)
  expect(reads).toBe(50_000)
  reads = 0
  const edited = [...notes]
  edited[20] = { ...note(20), pinned: false }
  edited[40000] = { ...note(40000), pinned: false }
  expect(count(edited, queries).at(-1)?.count).toBe(9998)
  const added = [note(50000), ...edited]
  expect(count(added, queries)[0]?.count).toBe(9999)
  const removed = added.toSpliced(11, 1)
  expect(count(removed, queries)[0]?.count).toBe(9998)
  expect(reads).toBeLessThan(10)
  expect(rows[0]?.count).toBe(10_000)
})

it('invalidates by resolved scope and conditions, including empty or index-backed branches, independently of row identity', () => {
  const notes = Array.from({ length: 200 }, (_, i) => note(i))
  const count = createSavedSearchCounter()
  const text: NoteQuery = { ...pinned, sets: [{ kind: 'link', ids: ['other'], negate: false }] }
  const book = branch('book', 'one')
  const tag = branch('tag', 't')
  const active = branch('status', 'active')
  const queries = [query('a', book), query('b', pinned, active), query('c', text, tag), query('d')]
  const changes = [
    notes,
    [...notes].reverse(),
    notes.slice(0, 80),
    Array.from({ length: 270 }, (_, i) => note(300 + i)),
    [],
    notes,
  ]
  const renamed = { search: { id: 'b', name: 'renamed' }, resolved: [pinned, active] }
  for (const list of changes) {
    for (const rows of [queries, [renamed, query('a', tag), query('c', book)], [], queries]) {
      expect(count(list, rows)).toEqual(
        rows.map(({ search, resolved }) => ({ ...search, count: countMatches(list, resolved) })),
      )
    }
  }
})
