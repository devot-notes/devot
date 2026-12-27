import { lazy, Suspense, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import type { SavedSearchRecord, TagRecord } from '../../../core'
import type { BookNode } from '../../../core/books'
import { MAX_SAVED_SEARCH_NAME_CHARS, savedQueryText } from '../../../core/savedSearches'
import { clipChars } from '../../../core/text'
import { useContextMenu, type MenuPoint } from '../contextMenu'
import type { Core } from '../core-client'
import { layoutOf, withLayout, type ListLayout, type ViewLayouts } from '../lastState'
import { SEARCH_FIELD_MENU } from '../savedSearchMenu'
import type { Selection } from '../Sidebar'
import { useStable } from '../stable'
import type { useSearch } from '../useSearch'
import type { Confirm } from './useConfirm'

const SavedSearchDialog = lazy(() =>
  import('../SavedSearchDialog').then((module) => ({ default: module.SavedSearchDialog })),
)

/** Saved searches: running one in the search field, saving the query typed, and editing them from the sidebar. */
export function useSavedSearches({
  search: searchState,
  core,
  bookTree,
  layouts,
  setLayouts,
  activeSearch,
  savedSearches,
  tags,
  workspaceNode,
  inTrash,
  inTemplates,
  editing,
  showLibrary,
  changeBooks,
  setConfirm,
}: {
  search: ReturnType<typeof useSearch>
  core: Core | undefined
  bookTree: readonly BookNode[]
  layouts: ViewLayouts
  setLayouts: Dispatch<SetStateAction<ViewLayouts>>
  activeSearch: string | undefined
  savedSearches: SavedSearchRecord[]
  tags: TagRecord[]
  workspaceNode: BookNode | undefined
  inTrash: boolean
  inTemplates: boolean
  editing: boolean
  showLibrary: (next: Selection, options?: { clearFilter?: boolean }) => void
  changeBooks: (change: (c: Core) => Promise<unknown>) => Promise<void>
  setConfirm: (confirm: Confirm) => void
}) {
  const { query, setQuery, setSearchIn } = searchState
  // Save Search (no `id`) or Edit Saved Search.
  const [searchDialog, setSearchDialog] = useState<{
    id?: string
    name: string
    query: string
    fromBlank?: boolean
  }>()
  const { setRanSearch } = searchState
  // A saved search runs in the search field: over every note, or over the workspace open.
  const activate = useStable((id: string, text: string) => {
    if (workspaceNode) {
      // showLibrary clears the answer. With an identical query and scope there is no new
      // search to refill it when choosing a second layout for the same saved query.
      if (!activeSearch || query !== text)
        showLibrary({ kind: 'book', id: workspaceNode.id }, { clearFilter: true })
    } else if (inTrash || inTemplates) showLibrary({ kind: 'all' })
    setSearchIn(workspaceNode ? 'view' : 'all')
    setQuery(text)
    setRanSearch(id)
  })
  const runSavedSearch = useStable((id: string) => {
    const search = savedSearches.find((s) => s.id === id)
    if (search) activate(id, search.query)
  })
  const newSavedSearch = useStable(() => {
    if (editing) setSearchDialog({ name: '', query: '', fromBlank: true })
  })
  const saveSearch = useStable(() => {
    const typed = query.trim()
    if (typed) {
      setSearchDialog({ name: clipChars(typed, MAX_SAVED_SEARCH_NAME_CHARS).trim(), query: typed })
    }
  })
  const sidebarEditSavedSearch = useStable((id: string) => {
    const search = savedSearches.find((s) => s.id === id)
    if (search) setSearchDialog({ id, name: search.name, query: search.query })
  })
  const sidebarRenameSavedSearch = useStable(
    (id: string, name: string) => void changeBooks((c) => c.renameSavedSearch(id, name)),
  )
  const sidebarPlaceSavedSearch = useStable(
    (id: string, targetId: string, where: 'before' | 'after') =>
      void changeBooks((c) => c.placeSavedSearch(id, targetId, where)),
  )
  const sidebarDeleteSavedSearch = useStable((id: string) =>
    setConfirm({
      kind: 'savedSearch',
      id,
      name: savedSearches.find((s) => s.id === id)?.name ?? '',
    }),
  )
  const workspaceId = workspaceNode?.id
  const currentInput = useStable(
    (previous: typeof searchState, workspace: string | undefined) =>
      previous.query === query &&
      previous.ranSearch === searchState.ranSearch &&
      previous.searchIn === searchState.searchIn &&
      workspace === workspaceId,
  )
  const layout = searchDialog?.id ? layoutOf(layouts, 'saved:' + searchDialog.id) : 'list'
  const finishSearchDialog = (change: { name: string; query: string; layout: ListLayout }) => {
    const open = searchDialog
    setSearchDialog(undefined)
    if (!open) return
    const { id } = open
    // Layout belongs to this window. A layout-only edit never rewrites a synced record.
    const saveLayout = (key: string) => {
      if (change.layout !== layout)
        setLayouts((was) => withLayout(was, 'saved:' + key, change.layout))
    }
    const sameQuery = id !== undefined && change.query === open.query
    if (sameQuery && change.name === open.name) return saveLayout(id)
    // As the core will keep it, so the field and the sidebar's highlight agree with the row.
    const saved = sameQuery ? open.query : savedQueryText(change.query, tags)
    const follow =
      open.fromBlank || (id === undefined ? open.query === query.trim() : id === activeSearch)
    void changeBooks(async (c) => {
      const created = id ?? (await c.createSavedSearch(change.name, saved))
      if (id !== undefined) {
        if (change.name !== open.name) await c.renameSavedSearch(id, change.name)
        if (saved !== open.query) await c.setSavedSearchQuery(id, saved)
      }
      saveLayout(created)
      // A newer search may have taken over while the write was outstanding.
      if (!follow || !currentInput(searchState, workspaceId)) return
      if (id === undefined) return activate(created, saved)
      if (saved !== query.trim()) setQuery(saved)
      setRanSearch(created)
    })
  }
  const showSearchFieldMenu = useContextMenu('searchField', SEARCH_FIELD_MENU, () => saveSearch())
  const openSearchFieldMenu = useStable((at: MenuPoint) => {
    if (editing) void showSearchFieldMenu({ query }, at)
  })
  const matchingResult = useStable((text: string) => {
    const results = searchState.results
    const scope = results?.search.scope
    if (
      !results ||
      results.search.query.trim() !== text ||
      scope?.filter ||
      (scope?.bookId ?? undefined) !== workspaceId
    )
      return
    return { count: results.found.length, capped: results.capped }
  })
  const preview = useMemo(
    () =>
      core
        ? async (text: string) => {
            const matched = matchingResult(text)
            if (matched) return matched
            const scope = workspaceId ? { bookId: workspaceId, filter: null } : undefined
            const { found, capped } = await core.search(text, scope)
            return { count: found.length, capped }
          }
        : undefined,
    [core, workspaceId, matchingResult],
  )
  const dialog = searchDialog ? (
    <Suspense fallback={null}>
      <SavedSearchDialog
        editing={searchDialog.id !== undefined}
        layout={layout}
        bookTree={bookTree}
        tags={tags}
        preview={preview}
        workspace={workspaceNode?.name}
        name={searchDialog.name}
        query={searchDialog.query}
        onSave={finishSearchDialog}
        onCancel={() => setSearchDialog(undefined)}
      />
    </Suspense>
  ) : null
  return {
    query,
    runSavedSearch,
    newSavedSearch,
    activeSearch,
    saveSearch,
    sidebarEditSavedSearch,
    sidebarRenameSavedSearch,
    sidebarPlaceSavedSearch,
    sidebarDeleteSavedSearch,
    openSearchFieldMenu,
    dialog,
  }
}
