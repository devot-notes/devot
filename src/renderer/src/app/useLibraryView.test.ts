// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { BookRecord, NoteStatus, NoteSummary } from '../../../core'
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

it('keeps navigation IDs on rename and resolves fresh live, template and trash summaries separately', () => {
  const selected = note(first, 'active')
  const other = note(second, 'none')
  const template = { ...note('template', 'none'), title: 'Layout' }
  const removed = note('trash', 'completed')
  const inputs: Parameters<typeof useLibraryView>[0] = {
    lists: { ...lists, notes: [selected, other], templates: [template], trashRows: [removed] },
    core: undefined,
    lastState: undefined,
    selected: first,
    search: { query: '', searchIn: 'all' } as ReturnType<typeof useSearch>,
  }
  const hook = renderHook(useLibraryView, { props: inputs, strict: true })
  const live = hook.current.liveById
  const known = hook.current.knownNotes.current
  const ids = hook.current.listedIds
  const set = hook.current.listedSet
  expect(set.has(first)).toBe(true)
  expect(live.has(removed.id)).toBe(false)
  expect(known.get(removed.id)).toBe(removed)
  const renamed = { ...selected, title: 'New title' }
  const replacement = { ...template, title: 'New layout' }
  hook.rerender({
    ...inputs,
    lists: { ...inputs.lists, notes: [renamed, other], templates: [replacement] },
  })
  expect(hook.current.listedIds).toBe(ids)
  expect(hook.current.listedSet).toBe(set)
  expect(hook.current.selectedNote).toBe(renamed)
  expect(hook.current.liveById.get(template.id)).toBe(replacement)
  expect(hook.current.knownNotes.current.get(first)).toBe(renamed)
  expect(live.get(first)).toBe(selected)
  expect(known.get(template.id)).toBe(template)
  expect([...hook.current.liveById.values()]).toEqual([renamed, other, replacement])
  expect([...hook.current.knownNotes.current.values()]).toEqual([
    renamed,
    other,
    replacement,
    removed,
  ])
  hook.rerender({
    ...inputs,
    lists: { ...inputs.lists, notes: [other], templates: [], trashRows: [selected] },
  })
  expect(hook.current.listedIds).toEqual([second])
  expect(hook.current.listedSet.has(first)).toBe(false)
  expect(hook.current.selectedNote).toBeUndefined()
  expect(hook.current.knownNotes.current.get(first)).toBe(selected)
  expect(hook.current.knownNotes.current.has(removed.id)).toBe(false)
})

it('updates navigation and multi-selection order when edits really reorder or filter rows', () => {
  const rows = [note(first, 'active'), note(second, 'none')]
  const inputs: Parameters<typeof useLibraryView>[0] = {
    lists: { ...lists, notes: rows },
    core: undefined,
    lastState: undefined,
    selected: first,
    search: { query: '', searchIn: 'all' } as ReturnType<typeof useSearch>,
  }
  const hook = renderHook(useLibraryView, { props: inputs })
  const ids = hook.current.listedIds
  const moved = ids[1]!
  const next = rows.map((row) => (row.id === moved ? { ...row, updatedAt: 400 } : row))
  act(() => hook.current.setMulti({ ids, lead: first, anchor: second }))
  hook.rerender({ ...inputs, lists: { ...inputs.lists, notes: next } })
  expect(hook.current.listedIds).toEqual([moved, ids[0]])
  expect(hook.current.selectedNotes.find((n) => n.id === moved)?.updatedAt).toBe(400)
  act(() => hook.current.setFilter({ kind: 'status', status: 'active' }))
  expect(hook.current.listedIds).toEqual([first])
  expect(hook.current.multiIds).toBeUndefined()
})

it('compares authorship memberships in linear work across stable and reordered refreshes', async () => {
  const ids = Array.from({ length: 500 }, (_, index) => String(index))
  let authored = ids
  let reads = 0
  const core = {
    agentWrites: async () => [],
    authoredNotes: async () =>
      new Proxy(authored, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads++
          return Reflect.get(target, key, receiver)
        },
      }),
  } as unknown as Core
  const inputs: Parameters<typeof useLibraryView>[0] = {
    lists: { ...lists, listsLoaded: true },
    core,
    lastState: undefined,
    selected: undefined,
    search: { query: '', searchIn: 'all' } as ReturnType<typeof useSearch>,
  }
  const hook = renderHook(useLibraryView, { props: inputs })
  await settle()
  const view = hook.current.agentWrites.view
  expect(view.authored.size).toBe(ids.length)
  for (const next of [ids.slice(), ids.slice().reverse()]) {
    reads = 0
    authored = next
    await act(() => hook.current.agentWrites.reload())
    expect(hook.current.agentWrites.view).toBe(view)
    expect(reads).toBeLessThan(4 * ids.length)
  }
  authored = [...ids.slice(1), 'new']
  await act(() => hook.current.agentWrites.reload())
  expect(hook.current.agentWrites.view.authored).toEqual(new Set(authored))
  authored = ids.slice(4)
  await act(() => hook.current.agentWrites.reload())
  expect(hook.current.agentWrites.view.authored).toEqual(new Set(authored))
})

const workspaceBooks = [
  { id: 'workspace', name: 'Workspace', parentId: null, deletedAt: null },
  { id: 'nested', name: 'Nested', parentId: 'workspace', deletedAt: null },
  { id: 'outside', name: 'Outside', parentId: null, deletedAt: null },
] as BookRecord[]

function workspaceInputs(notes: NoteSummary[], core?: Core): Parameters<typeof useLibraryView>[0] {
  return {
    lastState: { view: { kind: 'book', id: 'workspace' }, mode: 'split', filter: null },
    lists: { ...lists, notes, books: workspaceBooks, listsLoaded: true, savedSearches: [] },
    selected: undefined,
    core,
    search: { query: '', searchIn: 'all' } as ReturnType<typeof useSearch>,
  }
}

it('scopes counts in one pass without reading all IDs for empty authorship', () => {
  let ids = 0
  let memberships = 0
  const notes = Array.from({ length: 1000 }, (_, i) => ({
    ...note(String(i), 'active'),
    get id() {
      ids++
      return String(i)
    },
    get bookId() {
      memberships++
      return i % 2 ? 'nested' : 'outside'
    },
  }))
  const hook = renderHook(useLibraryView, { props: workspaceInputs(notes) })
  expect(hook.current.statuses.get('active')).toBe(1000)
  ids = memberships = 0
  act(() => hook.current.setWorkspace('workspace'))
  expect(hook.current.statuses.get('active')).toBe(500)
  expect(ids).toBe(0)
  expect(memberships).toBeLessThanOrEqual(notes.length)
})

it('limits author and unseen changes to the workspace when membership and writes change', async () => {
  let members: string[] = []
  const core = {
    agentWrites: async () =>
      members.map((id) => ({
        noteId: id,
        writeId: 'w' + id,
        kind: 'mcp',
        name: id,
        at: 5,
        created: false,
        seen: false,
      })),
    authoredNotes: async () => members,
  } as unknown as Core
  const inside = { ...active, bookId: 'nested' }
  const outside = { ...done, bookId: 'outside' }
  const hook = renderHook(useLibraryView, { props: workspaceInputs([inside, outside], core) })
  await settle()
  act(() => hook.current.setWorkspace('workspace'))
  expect(hook.current.agents).toHaveLength(0)
  members = [active.id, done.id, 'gone']
  await act(() => hook.current.agentWrites.reload())
  expect(hook.current.unseenAgents.noteIds).toEqual(new Set([active.id]))
  expect(hook.current.agents.map((agent) => agent.name)).toEqual([active.id])
  hook.rerender(
    workspaceInputs(
      [
        { ...inside, bookId: null },
        { ...outside, bookId: 'workspace' },
      ],
      core,
    ),
  )
  expect(hook.current.unseenAgents.noteIds).toEqual(new Set([done.id]))
  expect(hook.current.agents.map((agent) => agent.name)).toEqual([done.id])
  members = []
  await act(() => hook.current.agentWrites.reload())
  expect(hook.current.unseenAgents.count).toBe(0)
  expect(hook.current.agents).toHaveLength(0)
})

it('shares the full visible order for Select All, and rechecks stale anchors and IDs', () => {
  const notes = Array.from({ length: 1000 }, (_, index) => note(String(index), 'active'))
  const inputs = {
    ...workspaceInputs(notes),
    lastState: undefined,
  } as Parameters<typeof useLibraryView>[0]
  const hook = renderHook(useLibraryView, { props: inputs, strict: true })
  const ids = hook.current.listedIds
  const anchor = ids[40]!
  const lead = ids.at(-1)!
  act(() => hook.current.setMulti({ ids: ids.slice(), anchor, lead }))
  expect(hook.current.multiIds).toBe(ids)
  expect(hook.current.selectedNotes.map((item) => item.id)).toEqual(ids)
  expect(hook.current.shownSelection).toMatchObject({ anchor, lead })
  act(() => hook.current.setMulti({ ids: ids.slice(), anchor: 'gone', lead: 'missing' }))
  expect(hook.current.shownSelection).toMatchObject({ anchor: ids[0], lead: ids[0] })
  const stale = ids.slice()
  stale[0] = 'gone'
  act(() => hook.current.setMulti({ ids: stale, anchor, lead }))
  expect(hook.current.multiIds).toEqual(ids.slice(1))
  expect(hook.current.selectedNotes).toHaveLength(999)
})
