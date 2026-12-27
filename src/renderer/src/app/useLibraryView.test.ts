// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import type { NoteStatus, NoteSummary } from '../../../core'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'
import { useLibraryView } from './useLibraryView'
import type { useSearch } from '../useSearch'
import type { LibraryLists } from './useLibraryLists'

afterEach(unmountAll)

const first = '019a0000-0000-7000-8000-000000000001'
const second = '019a0000-0000-7000-8000-000000000002'
const note = (id: string, status: NoteStatus): NoteSummary => ({
  id,
  title: id,
  bookId: null,
  bodyVersion: 1,
  status,
  pinned: false,
  tagIds: [],
  updatedAt: 1,
  createdAt: 1,
})
const active = note('active', 'active')
const done = note('done', 'completed')
const related = note('related', 'none')
const lists = {
  notes: [active, done, related],
  books: [],
  tags: [],
  trash: [],
  trashRows: [],
  templates: [],
  authorship: 0,
  savedSearches: [first, second].map((id) => ({ id, name: id, query: 'project' })),
} as unknown as LibraryLists

function useResults({
  query = 'project',
  answered = query,
  ranSearch = first,
  book,
}: {
  query?: string
  answered?: string
  ranSearch?: string
  book?: string
}) {
  const search = { query: answered, scope: book ? { bookId: book, filter: null } : undefined }
  return useLibraryView({
    lastState: {
      view: { kind: 'all' },
      filter: null,
      mode: 'split',
      boards: ['saved:' + first],
      tables: ['saved:' + second],
    },
    core: undefined,
    lists,
    selected: undefined,
    search: {
      query,
      ranSearch,
      searchIn: 'all',
      results: { found: [done, active], search, capped: false },
      related: { notes: [related], search },
    } as unknown as ReturnType<typeof useSearch>,
  })
}

it('boards contain only saved matches and select cards in visual column order', () => {
  const hook = renderHook(useResults, { props: { ranSearch: first } })
  expect(hook.current.canBoard).toBe(true)
  expect(hook.current.boardShown).toBe(true)
  expect(hook.current.boardNotes.map((n) => n.id).sort()).toEqual(['active', 'done'])
  expect(hook.current.listedIds).toEqual(['active', 'done'])
  expect(hook.current.shownRelated).toEqual([])
  const key = hook.current.listView
  hook.rerender({ ranSearch: second })
  expect(hook.current.listView).not.toBe(key)
  expect(hook.current.tableShown).toBe(true)
})

it('quick searches and stale answers cannot take over a saved board', () => {
  const hook = renderHook(useResults, { props: { query: 'other', answered: 'other' } })
  expect(hook.current.canBoard).toBe(false)
  hook.rerender({ query: 'project', answered: 'other' })
  expect(hook.current.boardShown).toBe(false)
  hook.rerender({ query: 'project', answered: 'project' })
  expect(hook.current.boardShown).toBe(true)
})

it('does not reuse a previous workspace answer for a global saved board', () => {
  const hook = renderHook(useResults, { props: { book: 'other' } })
  expect(hook.current.activeSearch).toBeUndefined()
  expect(hook.current.canBoard).toBe(false)
})
