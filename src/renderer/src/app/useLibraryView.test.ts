// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NoteStatus, NoteSummary } from '../../../core'
import { renderHook, settle, unmountAll } from '../../../../tests/support/render-hook'
import { useLibraryView } from './useLibraryView'
import type { useSearch } from '../useSearch'
import type { LibraryLists } from './useLibraryLists'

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

it('exposes only the current table order to navigation and bulk actions', () => {
  const hook = renderHook(useResults, { props: { ranSearch: second } })
  expect(hook.current.listedIds).toEqual([])
  act(() => hook.current.reportTableRows(['done', 'active'], true))
  expect(hook.current.listedIds).toEqual(['done', 'active'])
  act(() => hook.current.setMulti({ ids: ['done', 'active'], anchor: 'done', lead: 'active' }))
  expect(hook.current.multiIds).toEqual(['done', 'active'])
  act(() => hook.current.reportTableRows(['active'], false))
  expect(hook.current.listedSet.has('done')).toBe(false)
  expect(hook.current.multiIds).toBeUndefined()
  act(() => hook.current.reportTableRows(['active', 'done'], true))
  expect(hook.current.multiIds).toHaveLength(2)
  act(() => hook.current.reportTableRows(['active'], true))
  expect(hook.current.multiIds).toBeUndefined()
  act(() => hook.current.reportTableRows(['active', 'done'], true))
  expect(hook.current.multiIds).toBeUndefined()
  act(() => hook.current.reportTableRows([], true))
  expect(hook.current.listedIds).toEqual([])
  hook.rerender({ ranSearch: first })
  expect(hook.current.listedIds).toEqual(['active', 'done'])
  hook.rerender({ ranSearch: second })
  expect(hook.current.listedIds).toEqual([])
})
import type { Core } from '../core-client'

afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
})

it('reads the agent lists once at startup without publishing empty choices while the library loads', async () => {
  const agentWrites = vi.fn<() => Promise<[]>>(async () => [])
  const authoredNotes = vi.fn<() => Promise<[]>>(async () => [])
  const storage = vi.spyOn(Storage.prototype, 'setItem')
  const choices = () =>
    storage.mock.calls.filter(
      ([key]) => key === 'devot.notebookChoices' || key === 'devot.templateChoices',
    )
  const core = { agentWrites, authoredNotes } as unknown as Core
  type Props = Parameters<typeof useLibraryView>[0]
  const emptyLists = {
    books: [],
    tags: [],
    savedSearches: [],
    notes: [],
    templates: [],
    trash: [],
    trashRows: [],
  }
  const props = (listsLoaded: boolean, authorship: number) => ({
    lastState: undefined,
    core,
    lists: { ...emptyLists, listsLoaded, authorship } as unknown as Props['lists'],
    search: { query: '', searchIn: 'all' } as Props['search'],
    selected: undefined,
  })
  const hook = renderHook(useLibraryView, { props: props(false, 0) })
  await settle()
  expect(agentWrites).not.toHaveBeenCalled()
  expect(authoredNotes).not.toHaveBeenCalled()
  expect(choices()).toHaveLength(0)
  hook.rerender(props(false, 1))
  await settle()
  expect(agentWrites).not.toHaveBeenCalled()
  hook.rerender(props(true, 1))
  await settle()
  expect(agentWrites).toHaveBeenCalledTimes(1)
  expect(authoredNotes).toHaveBeenCalledTimes(1)
  expect(choices()).toHaveLength(2)
  hook.rerender(props(true, 2))
  await settle()
  expect(agentWrites).toHaveBeenCalledTimes(2)
  expect(authoredNotes).toHaveBeenCalledTimes(2)
})
