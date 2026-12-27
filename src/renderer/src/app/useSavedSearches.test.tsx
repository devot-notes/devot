// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, settle, unmountAll } from '../../../../tests/support/render-hook'
import type { SavedSearchRecord } from '../../../core'
import type { ListLayout, ViewLayouts } from '../lastState'
import type { Core } from '../core-client'
import type { useSearch } from '../useSearch'
import { useSavedSearches } from './useSavedSearches'

afterEach(unmountAll)

type Dialog = ReactElement<{
  children: ReactElement<{
    name: string
    query: string
    layout: ListLayout
    onSave: (change: { name: string; query: string; layout: ListLayout }) => void
  }>
}>

const exampleId = '019a0000-0000-7000-8000-000000000001'
const existingId = '019a0000-0000-7000-8000-000000000002'
function show(blank = false, workspace = false, edit = false, activeSearch?: string) {
  let layouts: ViewLayouts = { boards: [], galleries: ['saved:' + existingId], tables: [] }
  const setLayouts: Parameters<typeof useSavedSearches>[0]['setLayouts'] = (change) => {
    layouts = typeof change === 'function' ? change(layouts) : change
  }
  const changed = vi.fn<() => void>()
  const setSearchIn = vi.fn<(scope: 'all' | 'view') => void>()
  const showLibrary = vi.fn<Parameters<typeof useSavedSearches>[0]['showLibrary']>()
  const setRanSearch = vi.fn<(id: string) => void>()
  const setQuery = vi.fn<(query: string) => void>()
  let complete!: (id: string) => void
  const core = {
    createSavedSearch: () =>
      new Promise<string>((resolve) => {
        complete = resolve
      }),
  } as unknown as Core
  const hook = renderHook(
    ({ query }: { query: string }) =>
      useSavedSearches({
        search: { query, setRanSearch, setQuery, setSearchIn } as unknown as ReturnType<
          typeof useSearch
        >,
        activeSearch,
        savedSearches: [{ id: existingId, name: 'Review', query: 'project' } as SavedSearchRecord],
        layouts,
        setLayouts,
        tags: [],
        bookTree: [],
        workspaceNode: workspace
          ? {
              id: 'work',
              name: 'Projects',
              parentId: null,
              depth: 0,
              aiAccess: false,
              icon: null,
              iconColor: null,
              children: [],
            }
          : undefined,
        core,
        inTrash: false,
        inTemplates: false,
        editing: true,
        showLibrary,
        setConfirm: () => {},
        changeBooks: async (change) => {
          changed()
          await change(core)
        },
      }),
    { props: { query: 'project' } },
  )
  act(() => {
    if (edit) hook.current.sidebarEditSavedSearch(existingId)
    else if (blank) hook.current.newSavedSearch()
    else hook.current.saveSearch()
  })
  const dialog = hook.current.dialog as Dialog
  const save = (query: string, layout: ListLayout = 'list') =>
    act(() => dialog.props.children.props.onSave({ query, name: 'Review', layout }))
  return {
    setRanSearch,
    setQuery,
    setSearchIn,
    showLibrary,
    layouts: () => layouts,
    changed,
    fields: dialog.props.children.props,
    save,
    hook,
    complete: (id: string) => complete(id),
  }
}

it('follows the newly created row even if another saved search uses the same query', async () => {
  const { setRanSearch, save, complete } = show()
  save('project')
  complete('created')
  await settle()
  expect(setRanSearch).toHaveBeenCalledWith('created')
})

it('leaves the live query alone until the save succeeds and never replaces newer input', async () => {
  const { setRanSearch, setQuery, save, hook, complete } = show()
  save('project status:active')
  expect(setQuery).not.toHaveBeenCalled()
  hook.rerender({ query: 'something else' })
  complete('created')
  await settle()
  expect(setQuery).not.toHaveBeenCalled()
  expect(setRanSearch).not.toHaveBeenCalled()
})

it('starts a blank search independently of the text field and opens the saved row in its workspace', async () => {
  const { setRanSearch, setQuery, setSearchIn, showLibrary, save, complete, fields } = show(
    true,
    true,
  )
  expect(fields).toMatchObject({ name: '', query: '' })
  save('status:active')
  expect(showLibrary).not.toHaveBeenCalled()
  complete('fresh')
  await settle()
  expect(showLibrary).toHaveBeenCalledWith({ kind: 'book', id: 'work' }, { clearFilter: true })
  expect(setSearchIn).toHaveBeenCalledWith('view')
  expect(setRanSearch).toHaveBeenCalledWith('fresh')
  expect(setQuery).toHaveBeenCalledWith('status:active')
})

it('a later search wins over a pending blank search creation', async () => {
  const { setRanSearch, setQuery, setSearchIn, save, complete, hook } = show(true)
  save('status:active')
  hook.rerender({ query: 'newer' })
  complete('fresh')
  await settle()
  expect(setSearchIn).not.toHaveBeenCalled()
  expect(setRanSearch).not.toHaveBeenCalled()
  expect(setQuery).not.toHaveBeenCalled()
})

it('assigns the selected layout to the new row only after its creation succeeds', async () => {
  const { save, layouts, complete, setSearchIn } = show()
  save('project', 'board')
  expect(layouts().boards).toEqual([])
  complete(exampleId)
  await settle()
  expect(layouts().boards).toEqual(['saved:' + exampleId])
  expect(layouts().galleries).toEqual(['saved:' + existingId])
  expect(setSearchIn).toHaveBeenCalledWith('all')
})

it('restores and changes an existing layout without writing the synced search again', () => {
  const { fields, save, layouts, changed } = show(false, false, true)
  expect(fields.layout).toBe('gallery')
  save('project', 'table')
  expect(changed).not.toHaveBeenCalled()
  expect(layouts().tables).toEqual(['saved:' + existingId])
  expect(layouts().galleries).toEqual([])
})

it('keeps the live workspace answer when switching between saved layouts with the same query', () => {
  const { hook, showLibrary, setSearchIn, setRanSearch } = show(false, true, false, exampleId)
  act(() => hook.current.runSavedSearch(existingId))
  expect(showLibrary).not.toHaveBeenCalled()
  expect(setSearchIn).toHaveBeenCalledWith('view')
  expect(setRanSearch).toHaveBeenCalledWith(existingId)
})
