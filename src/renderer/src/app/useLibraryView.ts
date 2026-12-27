import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sameItems } from '../../../core/arrays'
import type { NoteStatus, NoteSummary } from '../../../core'
// Imported directly, not via the core index, to keep the preview pipeline out of the main bundle.
import {
  bookCounts,
  bookWithDescendants,
  buildBookTree,
  TEMPLATES_BOOK_ID,
} from '../../../core/books'
import { savedSearchBranches } from '../../../core/savedSearches'
import { highlightTerms, parseSearch, searchPattern, type SearchScope } from '../../../core/search'
import { noteGroups, statusCounts, tagCounts, type NoteFilter } from '../../../core/tags'
import { findBookNode, workspaceParents, workspaceTree } from '../../../core/workspace'
import { inNotes, useAgentWrites } from '../agentWrites'
import { writerLabel } from '../authorshipLabels'
import { boardColumns, boardOrder, boardStatuses } from '../board'
import type { Core } from '../core-client'
import { useEditorSetting } from '../editorSettings'
import { format, t } from '../i18n'
import { useLocale } from '../liveLocale'
import {
  isBoardView,
  isGalleryView,
  layoutOf,
  type LastState,
  type ListLayout,
  type ViewLayouts,
} from '../lastState'
import { createListOrder, createRowLookup, listLookup } from '../listIndex'
import type { ListSelection } from '../listSelection'
import { sameCounts, sameSearchRows } from '../listUpdates'
import { applyOrder, orderChip, orderLabel, sortLocales, sortView, useListOrder } from '../noteSort'
import { choicesFromTree, publishNotebooks, publishTemplates } from '../notebookChoices'
import { createSavedSearchCounter } from '../savedSearchCounts'
import { agentFilter, type Selection, type SidebarWorkspace } from '../Sidebar'
import { UNSEEN_AGENT_WRITER, unseenAgentsFilter } from '../sidebar/model'
import { useKept } from '../stable'
import type { useSearch } from '../useSearch'
import type { LibraryLists } from './useLibraryLists'
import { useCountedNotes, useNoteGroups } from './useListedNotes'

const NO_RELATED: NoteSummary[] = []
const NO_NOTES: NoteSummary[] = []

function lazySet(items: readonly string[]): ReadonlySet<string> {
  let materialized: Set<string> | undefined
  const get = () => (materialized ??= new Set(items))
  return {
    get size() {
      return get().size
    },
    has: (value) => get().has(value),
    forEach: (cb, thisArg) => get().forEach(cb, thisArg),
    entries: () => get().entries(),
    keys: () => get().keys(),
    values: () => get().values(),
    [Symbol.iterator]: () => get()[Symbol.iterator](),
  }
}

/** The view the window shows (library, workspace, filter, layout, selection) and the lists, counts and names derived from it. */
export function useLibraryView({
  lastState,
  core,
  lists,
  search: searchState,
  selected,
}: {
  lastState: LastState | undefined
  core: Core | undefined
  lists: LibraryLists
  search: ReturnType<typeof useSearch>
  selected: string | undefined
}) {
  const { notes, books, tags, savedSearches, trash, trashRows, templates, authorship } = lists
  const { listsLoaded } = lists
  const { results, searchIn } = searchState
  const searching = searchState.query.trim() !== '' && results !== undefined
  const [library, setLibrary] = useState<Selection>(() => lastState?.view ?? { kind: 'all' })
  // Notebook open as a workspace (the sidebar shows only it); a view or note outside it, or the notebook going, leaves it.
  const [workspace, setWorkspace] = useState<string | null>(() =>
    lastState?.view.kind === 'book' ? (lastState.workspace ?? null) : null,
  )
  const [filter, setFilter] = useState<NoteFilter | null>(() =>
    lastState?.view.kind === 'templates' ? null : (lastState?.filter ?? null),
  )
  // Several notes selected (listSelection.ts); the open note stays open among them. Bound to the view it was made in (`listView`).
  const [multi, setMultiIn] = useState<{
    view: string
    selection: ListSelection
  }>()
  // The library views shown as a board (lastState.ts).
  const [layouts, setLayouts] = useState<ViewLayouts>(() => ({
    boards: lastState?.boards ?? [],
    galleries: lastState?.galleries ?? [],
    tables: lastState?.tables ?? [],
  }))
  const tree = useMemo(() => buildBookTree(books), [books])
  // The empty arrays before the first list arrives are placeholders. Keep
  // Settings' last choices until the window has the actual library.
  useEffect(() => {
    if (listsLoaded) publishNotebooks(choicesFromTree(tree))
  }, [tree, listsLoaded])
  useEffect(() => {
    if (listsLoaded) publishTemplates(templates.map((n) => ({ id: n.id, title: n.title })))
  }, [templates, listsLoaded])
  const counted = useCountedNotes(notes)
  const counts = useKept(
    useMemo(() => bookCounts(counted, books), [counted, books]),
    sameCounts,
  )
  const libraryBook = library.kind === 'book' ? books.find((b) => b.id === library.id) : undefined
  const workspaceFound = useMemo(
    () => (workspace === null ? undefined : findBookNode(tree, workspace)),
    [tree, workspace],
  )
  const workspaceIds = useMemo(
    () => (workspaceFound ? bookWithDescendants(books, workspaceFound.id) : undefined),
    [books, workspaceFound],
  )
  const workspaceNode =
    workspaceFound && library.kind === 'book' && workspaceIds?.has(library.id)
      ? workspaceFound
      : undefined
  const inTrash = library.kind === 'trash'
  const inTemplates = library.kind === 'templates'
  // The first refresh changes authorship. Waiting for it avoids loading both
  // agent indexes once at core adoption and again as the first rows land.
  const agentWrites = useAgentWrites(listsLoaded ? core : undefined, authorship)
  const sidebarNotes = useMemo(
    () =>
      workspaceNode && workspaceIds
        ? counted.filter(({ bookId }) => bookId !== null && workspaceIds.has(bookId))
        : counted,
    [counted, workspaceNode, workspaceIds],
  )
  // The Agents section only needs the workspace's IDs when there are
  // writes to scope. Reuse the counted rows, even as agent records reload.
  const hasWrites = agentWrites.view.byNote.size > 0 || agentWrites.view.authored.size > 0
  const workspaceNoteIds = useMemo(() => {
    if (!workspaceNode || !hasWrites) return
    const ids = new Set<string>()
    for (const note of sidebarNotes) ids.add(note.id)
    return ids
  }, [sidebarNotes, workspaceNode, hasWrites])
  const scopedWrites = useMemo(
    () => (workspaceNoteIds ? inNotes(agentWrites.view, workspaceNoteIds) : agentWrites.view),
    [agentWrites.view, workspaceNoteIds],
  )
  const agents = scopedWrites.agents
  const unseenAgents = useMemo(
    () => ({ count: scopedWrites.unseenCount, noteIds: scopedWrites.unseenNoteIds }),
    [scopedWrites],
  )
  const unseenWritesByNote = useMemo(() => {
    const byNote = new Map<string, string[]>()
    for (const [noteId, rows] of scopedWrites.byNote) {
      const ids = rows.filter((row) => !row.seen && row.kind !== 'aiEdit').map((row) => row.writeId)
      if (ids.length > 0) byNote.set(noteId, ids)
    }
    return byNote
  }, [scopedWrites])
  // An agent's filter takes the notes it changed from this device's rows as they are now.
  const activeFilter = useMemo(() => {
    if (inTemplates) return null
    if (filter?.kind === 'tag' && !tags.some((tag) => tag.id === filter.tagId)) return null
    if (filter?.kind !== 'agent') return filter
    if (filter.writer === UNSEEN_AGENT_WRITER) {
      return unseenAgents.count > 0 ? unseenAgentsFilter(unseenAgents.noteIds) : null
    }
    const agent = agents.find((a) => a.key === filter.writer)
    return agent ? agentFilter(agent) : null
  }, [inTemplates, filter, tags, agents, unseenAgents])
  // An agent filter whose agent is gone (its notes were trashed, or a workspace holds none of
  // them) is cleared, not only hidden: it must not turn back on by itself when the agent writes
  // again. Adjusted while rendering (React's rule for state that a change of inputs made stale),
  // so the list and the sidebar both see no filter at once.
  if (
    filter?.kind === 'agent' &&
    (filter.writer === UNSEEN_AGENT_WRITER
      ? unseenAgents.count === 0
      : !agents.some((agent) => agent.key === filter.writer))
  ) {
    setFilter(null)
  }
  const inView = searchIn === 'view' && !inTrash && !inTemplates
  // A search over every note shows nothing selected in the sidebar; the view returns when the search clears, and a row pressed meanwhile shows its own view.
  const searchingAll = searching && !inView
  const viewBookId = libraryBook?.id ?? null
  // The field runs a saved search when it holds its query over what that one searches: every note, or the workspace.
  const searchesSaved = !inView
    ? !workspaceNode
    : !activeFilter && viewBookId === (workspaceNode?.id ?? null)
  // The row clicked, while the field still holds its query; else the first row with that query.
  const typedQuery = searchState.query.trim()
  // During debounce, results may still belong to another query or workspace.
  const answered = results?.search
  const activeSearch =
    searching &&
    searchesSaved &&
    answered?.query.trim() === typedQuery &&
    !answered.scope?.filter &&
    (answered.scope?.bookId ?? null) === (workspaceNode?.id ?? null)
      ? (
          savedSearches.find((s) => s.id === searchState.ranSearch && s.query === typedQuery) ??
          savedSearches.find((s) => s.query === typedQuery)
        )?.id
      : undefined
  // Persist only the saved id. Quick searches never put query text in preferences.
  const savedView = activeSearch ? 'saved:' + activeSearch : undefined
  const listOrder = useListOrder(
    savedView ??
      sortView({
        search: searching,
        bookId: inTemplates ? TEMPLATES_BOOK_ID : (libraryBook?.id ?? null),
        filter: activeFilter,
      }),
  )
  const order = listOrder.order
  const libraryView =
    savedView ??
    `${sortView({ search: false, bookId: null, filter: activeFilter })}|${libraryBook?.id ?? ''}`
  const listView = searching
    ? `search|${activeSearch ?? ''}|${JSON.stringify(results.search)}`
    : inTrash
      ? 'trash'
      : inTemplates
        ? 'templates'
        : libraryView
  const canBoard =
    (!searching || savedView !== undefined) && !inTrash && !inTemplates && isBoardView(libraryView)
  const libraryLayout = layoutOf(layouts, libraryView)
  const boardShown = canBoard && libraryLayout === 'board'
  // A search within a view shown as a gallery shows its results as one.
  const canGallery =
    !inTrash &&
    !inTemplates &&
    isGalleryView(libraryView) &&
    (savedView !== undefined || !searching || (searchIn === 'view' && libraryLayout !== 'board'))
  const galleryShown = canGallery && libraryLayout === 'gallery'
  const tableShown = canGallery && libraryLayout === 'table'
  const shownLayout: ListLayout = boardShown
    ? 'board'
    : galleryShown
      ? 'gallery'
      : tableShown
        ? 'table'
        : 'list'
  const boardDropped = useEditorSetting('boardDropped')
  const boardStatusList = useMemo(() => boardStatuses(boardDropped), [boardDropped])
  const locale = useLocale()
  const locales = useMemo(() => sortLocales(navigator.languages, locale), [locale])
  const sortButtonRef = useRef<HTMLButtonElement>(null)
  const showOrder = listOrder.show
  const sortLabel = format(t('sort.current'), { order: orderLabel(order) })
  const sortChip = orderChip(order)
  const sortButton = useMemo(
    () => ({
      label: sortLabel,
      chip: sortChip,
      onOpen: (anchor: HTMLElement) => void showOrder(anchor),
    }),
    [sortLabel, sortChip, showOrder],
  )
  const groups = useNoteGroups(notes, books, libraryBook?.id ?? null, activeFilter, order, locales)
  // A card moved shows in its new column at once, until the lists have the change.
  const [movedTo, setMovedTo] = useState<ReadonlyMap<string, NoteStatus>>(() => new Map())
  const templateRows = useMemo(
    () => noteGroups(applyOrder(templates, order, locales)),
    [templates, order, locales],
  )
  const shownResults = useMemo(() => {
    const found = results?.found ?? []
    // Search looks at notes, not at this device's agent rows: an agent's view keeps to its notes here.
    const agentNotes =
      results?.search.scope && activeFilter?.kind === 'agent' ? activeFilter.noteIds : undefined
    return applyOrder(
      agentNotes ? found.filter((n) => agentNotes.has(n.id)) : found,
      order,
      locales,
    )
  }, [results, order, locales, activeFilter])
  // Related notes supplement the list only. Other layouts show exact matches.
  const related = searchState.related
  const shownRelated = useMemo(() => {
    if (
      !results ||
      boardShown ||
      galleryShown ||
      tableShown ||
      related?.search !== results.search
    ) {
      return NO_RELATED
    }
    const listed = new Set(shownResults.map((n) => n.id))
    const agentNotes =
      results.search.scope && activeFilter?.kind === 'agent' ? activeFilter.noteIds : undefined
    const kept = related.notes.filter(
      (n) => !listed.has(n.id) && (!agentNotes || agentNotes.has(n.id)),
    )
    return kept.length > 0 ? kept : NO_RELATED
  }, [results, related, shownResults, boardShown, galleryShown, tableShown, activeFilter])
  const layoutNotes = useMemo(() => {
    if (!canBoard && !galleryShown && !tableShown) return NO_NOTES
    return searching
      ? shownResults
      : activeFilter?.kind === 'pinned'
        ? groups.pinned
        : groups.pinned.length === 0
          ? groups.others
          : [...groups.pinned, ...groups.others]
  }, [canBoard, galleryShown, tableShown, searching, shownResults, activeFilter, groups])
  const galleryNotes = galleryShown || tableShown ? layoutNotes : NO_NOTES
  const boardNotes = useMemo(() => {
    if (!canBoard) return NO_NOTES
    if (movedTo.size === 0) return layoutNotes
    return layoutNotes.map((n) => {
      const status = movedTo.get(n.id)
      return status === undefined || status === n.status ? n : { ...n, status }
    })
  }, [canBoard, layoutNotes, movedTo])
  const tagsById = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags])
  const statuses = useKept(
    useMemo(() => statusCounts(sidebarNotes), [sidebarNotes]),
    sameCounts,
  )
  const sidebarTagged = useKept(
    useMemo(() => tagCounts(sidebarNotes), [sidebarNotes]),
    sameCounts,
  )
  // Counted from the listed notes' fields, so a status or tag change shows at once; one with text has no count (only a search finds text).
  const savedSearchQueries = useMemo(() => {
    const scope = workspaceNode ? { bookId: workspaceNode.id, filter: null } : undefined
    return savedSearches.map((search) => ({
      search,
      resolved: savedSearchBranches(search, { books, tags, scope }),
    }))
  }, [savedSearches, books, tags, workspaceNode])
  const [countSavedSearches] = useState(createSavedSearchCounter)
  const savedSearchRows = useKept(
    useMemo(
      () => countSavedSearches(sidebarNotes, savedSearchQueries),
      [countSavedSearches, savedSearchQueries, sidebarNotes],
    ),
    sameSearchRows,
  )
  const sidebarTags = useMemo(
    () => (workspaceNode ? tags.filter((tag) => (sidebarTagged.get(tag.id) ?? 0) > 0) : tags),
    [workspaceNode, tags, sidebarTagged],
  )
  const sidebarTree = useMemo(
    () => (workspaceNode ? workspaceTree(tree, workspaceNode.id) : tree),
    [tree, workspaceNode],
  )
  const sidebarWorkspace = useMemo<SidebarWorkspace | undefined>(
    () =>
      workspaceNode
        ? {
            book: workspaceNode,
            parents: workspaceParents(tree, workspaceNode.id),
            library: tree,
          }
        : undefined,
    [tree, workspaceNode],
  )
  const pinnedCount = useMemo(() => {
    let count = 0
    for (const n of counted) if (n.pinned) count += 1
    return count
  }, [counted])
  const [lookup] = useState(createRowLookup<NoteSummary>)
  const liveById = useMemo(() => lookup(notes, templates), [lookup, notes, templates])
  const trashById = useMemo(() => {
    if (!trashRows.length) return
    const map = new Map<string, NoteSummary>()
    for (const n of trashRows) map.set(n.id, n)
    return map
  }, [trashRows])
  const noteById = useMemo(() => {
    if (!trashById) return liveById
    // The current selection and cross-window updates need only get/has.
    // Copying every live row for a single trashed note doubles the index.
    return listLookup(
      (id) => trashById.get(id) ?? liveById.get(id),
      () => {
        const all = new Map(liveById)
        for (const [id, row] of trashById) all.set(id, row)
        return all
      },
    )
  }, [liveById, trashById])
  const filterLabel =
    activeFilter === null
      ? undefined
      : activeFilter.kind === 'pinned'
        ? t('sidebar.pinned')
        : activeFilter.kind === 'status'
          ? t(`status.${activeFilter.status}`)
          : activeFilter.kind === 'agent'
            ? activeFilter.writer === UNSEEN_AGENT_WRITER
              ? t('sidebar.unseenChanges')
              : (() => {
                  const agent = agents.find((a) => a.key === activeFilter.writer)
                  return agent ? writerLabel(agent) : undefined
                })()
            : tags.find((tag) => tag.id === activeFilter.tagId)?.name
  const selectedNote = selected !== undefined ? liveById.get(selected) : undefined
  const selectedIsTemplate = selectedNote?.bookId === TEMPLATES_BOOK_ID
  const viewName =
    filterLabel !== undefined && libraryBook
      ? format(t('search.filterInBook'), {
          filter: filterLabel,
          book: libraryBook.name,
        })
      : (filterLabel ?? libraryBook?.name ?? t('sidebar.allNotes'))
  const searchScope = useMemo<SearchScope | undefined>(
    () =>
      inView
        ? { bookId: viewBookId, filter: activeFilter?.kind === 'agent' ? null : activeFilter }
        : undefined,
    [inView, viewBookId, activeFilter],
  )
  const resultsQuery = results?.search.query ?? ''
  const highlight = useMemo(() => {
    const terms = highlightTerms(parseSearch(resultsQuery), tags)
    return {
      title: searchPattern(terms.title),
      body: searchPattern(terms.body),
    }
  }, [resultsQuery, tags])

  // A table can narrow and reorder this view locally. Until it publishes its
  // rows, the window must not run Select All against the unfiltered source.
  const [tableListing, setTableListing] = useState<{
    view: string
    ids: string[]
    complete: boolean
  }>()
  const reportTableRows = useCallback(
    (ids: string[], complete: boolean) => {
      setTableListing((previous) =>
        previous?.view === listView &&
        previous.complete === complete &&
        sameItems(previous.ids, ids)
          ? previous
          : { view: listView, ids, complete },
      )
    },
    [listView],
  )
  const published = tableShown && tableListing?.view === listView ? tableListing : undefined
  if (tableListing && !published) setTableListing(undefined)
  const [orderedIds] = useState(createListOrder)
  const listedIds = useMemo(() => {
    if (tableShown) return published?.ids ?? []
    if (boardShown) return boardOrder(boardColumns(boardNotes, boardStatusList))
    if (searching) {
      const out: string[] = []
      for (const n of shownResults) out.push(n.id)
      for (const n of shownRelated) out.push(n.id)
      return out
    }
    if (inTrash) return orderedIds([trash])
    if (inTemplates) return orderedIds([templateRows.pinned, templateRows.others])
    return orderedIds(
      activeFilter?.kind === 'pinned' ? [groups.pinned] : [groups.pinned, groups.others],
    )
  }, [
    orderedIds,
    searching,
    shownResults,
    shownRelated,
    inTrash,
    trash,
    inTemplates,
    templateRows,
    activeFilter,
    groups,
    boardShown,
    boardNotes,
    boardStatusList,
    tableShown,
    published,
  ])
  // Multi selection is kept to the listed notes: fewer than two is none.
  const setMulti = (selection: ListSelection | undefined) =>
    setMultiIn(selection ? { view: listView, selection } : undefined)
  const listedSet = useMemo(() => lazySet(listedIds), [listedIds])
  const shownSelection = useMemo(() => {
    if (!multi || multi.view !== listView) return undefined
    // Select All already carries the visible sequence. Check it directly
    // instead of building a second index and another full array of IDs.
    const all = sameItems(multi.selection.ids, listedIds)
    const ids = all ? listedIds : multi.selection.ids.filter((id) => listedSet.has(id))
    if (ids.length < 2) return
    const has = (id: string) => (all ? listedIds.includes(id) : listedSet.has(id))
    const anchor = has(multi.selection.anchor) ? multi.selection.anchor : ids[0]!
    const lead = has(multi.selection.lead) ? multi.selection.lead : anchor
    return { ids, anchor, lead }
  }, [multi, listView, listedSet, listedIds])
  const multiIds = shownSelection?.ids
  // Another view starts without a selection, also when this one comes back.
  if (multi && multi.view !== listView) setMultiIn(undefined)
  // Do not re-select rows hidden by an applied filter when the filter is
  // cleared. While property batches load, more selected rows can still arrive.
  else if (multi && published?.complete && multi.selection.ids.length !== (multiIds?.length ?? 0))
    setMulti(shownSelection)
  const knownNotes = useRef(noteById)
  // oxlint-disable-next-line react/refs -- Callbacks made in this render look notes up in its lists.
  knownNotes.current = noteById
  const selectedNotes = useMemo(() => {
    const rows: NoteSummary[] = []
    if (multiIds) {
      for (const id of multiIds) {
        const row = noteById.get(id)
        if (row) rows.push(row)
      }
    }
    return rows
  }, [multiIds, noteById])

  return {
    activeSearch,
    searching,
    library,
    setLibrary,
    workspace,
    setWorkspace,
    filter,
    setFilter,
    layouts,
    setLayouts,
    setMultiIn,
    setMulti,
    setMovedTo,
    movedTo,
    tree,
    counts,
    libraryBook,
    workspaceIds,
    workspaceNode,
    inTrash,
    inTemplates,
    agentWrites,
    agents,
    unseenAgents,
    unseenWritesByNote,
    activeFilter,
    listOrder,
    libraryView,
    listView,
    canBoard,
    boardShown,
    canGallery,
    galleryShown,
    tableShown,
    shownLayout,
    boardStatusList,
    locales,
    sortButtonRef,
    sortButton,
    groups,
    boardNotes,
    templateRows,
    shownResults,
    shownRelated,
    galleryNotes,
    tagsById,
    statuses,
    sidebarTagged,
    liveById,
    savedSearchQueries,
    savedSearchRows,
    sidebarTags,
    sidebarTree,
    sidebarWorkspace,
    pinnedCount,
    filterLabel,
    selectedNote,
    selectedIsTemplate,
    viewName,
    inView,
    searchingAll,
    searchScope,
    highlight,
    listedIds,
    reportTableRows,
    listedSet,
    shownSelection,
    multiIds,
    books,
    knownNotes,
    selectedNotes,
  }
}

export type ViewState = ReturnType<typeof useLibraryView>
