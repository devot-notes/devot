import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { bookWithDescendants } from '../../core/books'
import { useActivityMenu } from './Activity'
import { useSourceJump, type SourceTarget } from './app/useSourceJump'
import { TaskReminders } from './TaskReminders'
import { useGraphCommand } from './graph/command'

import { GraphScreen } from './graph/GraphScreen'
import { areaOf, areaTargets, nextArea, usePaneTab } from './areas'
import { useKeymap } from './commands/shortcutSettings'
import { listLibrary, storage } from './core-client'
import { useCoreSession, useCoreStart, useQuitAndClose } from './coreSession'
import { countsStore } from './CountsFooter'
import { refuseTextDrops } from './dragData'
import type { EditorHandle } from './editor/handle'
import { changeEditorSettings, editorSettings, useEditorSetting } from './editorSettings'
import { dbChanged } from './externalChanges'
import type { FindTarget } from './find/target'
import { useFind } from './find/useFind'
import { currentWindowLabel, isSecondaryLabel } from './focus'
import { useFocusRescue } from './focusRescue'
import { useHistoryBar } from './HistoryBar'
import { useCliAppend, useHttpApi, useQuickCapture } from './hostCalls'
import { useImageMenu, type SetImageSize } from './imageMenu'
import { useImageViewer } from './useImageViewer'
import { currentLastStateStore } from './lastState'
import { startLicence, useEditing } from './licence'
import { useLicenceLink } from './LicenceLink'
import { coalesced, listsLink } from './mainWindows'
import { useMarkdownMirror } from './MarkdownMirror'
import { useNoteActions } from './noteActions'
import type { ApplyRestore } from './NoteEditor'
import { relayLink } from './noteRelay'
import { usePlugins } from './plugins/usePlugins'
import { useSaveAtTrialEnd, useSaveOnHide } from './saveGuards'
import { useSheets } from './sheets'
import type { Selection, SidebarMenus } from './Sidebar'
import { useStable } from './stable'
import { StartFailure } from './StartFailure'
import { runsSync, startSyncStatus, useSyncEngine, useSyncSnapshot } from './sync'
import { textStore } from './textStore'
import { ToolTips } from './ToolTips'
import { useUpdates } from './UpdateNotice'
import { useLastState } from './useLastState'
import { useSearch, useSearchRuns } from './useSearch'
import { useWarmUp } from './warmUp'
import { useFocusRequest, useRequestedFocus } from './app/focusRequest'
import { useListLoaders } from './app/listLoaders'
import { LibraryDialogs } from './app/LibraryDialogs'
import { ListPane } from './app/ListPane'
import { useNoteTabs } from './app/useNoteTabs'
import { NotePane } from './app/NotePane'
import { useAiAccess } from './app/useAiAccess'
import { useAiEdits } from './app/useAiEdits'
import { useAppCommands } from './app/useAppCommands'
import { useAppDeepLinks } from './app/useAppDeepLinks'
import { useAuthorshipNotice, useShownWrites } from './app/useAuthorship'
import { useBoardMoves } from './app/useBoardMoves'
import { useConfirm } from './app/useConfirm'
import { useExport } from './app/useExport'
import { useExternalMerge } from './app/useExternalMerge'
import { useLibraryChanges } from './app/useLibraryChanges'
import { useLibraryLists, useNoteWindowChanges } from './app/useLibraryLists'
import { useLibrarySidebar } from './app/useLibrarySidebar'
import { useLibraryView } from './app/useLibraryView'
import { useListProps } from './app/useListProps'
import { useMode, useModeSwitch } from './app/useMode'
import { useNoteHeaderMenus } from './app/useNoteHeaderMenus'
import { useNoteHistory } from './app/useNoteHistory'
import { requestNoteInfo } from './noteInfo/command'
import { inspectorRoute } from './outline/inspectorTab'
import { dailySettings, useNoteMaking } from './app/useNoteMaking'
import { useNoteOpening } from './app/useNoteOpening'
import { useOpenNote } from './app/useOpenNote'
import { useOutline } from './app/useOutline'
import {
  usePalette,
  usePaletteBodySearch,
  usePaletteKeyboard,
  usePaletteLibrary,
} from './app/usePalette'
import { useListLayoutFade, usePanes, useSidebarMenu } from './app/usePanes'
import { useQuickTagNote } from './app/useQuickTagNote'
import { useSavedSearches } from './app/useSavedSearches'
import { useSaveNotice } from './app/useSaveNotice'
import { useScrollEdges } from './app/useScrollEdges'
import { useSearchIndex } from './app/useSearchIndex'
import { useTitleRename } from './app/useTitleRename'
import { useTrash, useTrashList } from './app/useTrash'
import { useViewChanges } from './app/useViewChanges'
import { WindowNotices } from './app/WindowNotices'
import { WindowSheets } from './app/WindowSheets'

const Desk = lazy(() => import('./desk/Desk').then((m) => ({ default: m.Desk })))
const TasksDialog = lazy(() => import('./TasksDialog').then((m) => ({ default: m.TasksDialog })))
const AgentReviewDialog = lazy(() =>
  import('./AgentReviewDialog').then((m) => ({ default: m.AgentReviewDialog })),
)
const AgentHistoryDialog = lazy(() =>
  import('./AgentHistoryDialog').then((m) => ({ default: m.AgentHistoryDialog })),
)
const DailyCalendar = lazy(() =>
  import('./daily/DailyCalendar').then((m) => ({ default: m.DailyCalendar })),
)
const ShareWebSheet = lazy(() =>
  import('./ShareWebSheet').then((m) => ({ default: m.ShareWebSheet })),
)

// Other main windows hear of this window's writes this long after the first of a burst, and load their lists this long after hearing (mainWindows.ts).
const LISTS_WROTE_MS = 250
const LISTS_RELOAD_MS = 400

export function App() {
  // The last state restores view, filter and mode at once, the open note once the lists load (lastState.ts).
  const lastStateStore = useMemo(() => currentLastStateStore(), [])
  const [lastState] = useState(() => lastStateStore.load())
  // Tooltips name the keys in effect; they follow the user's changes.
  useKeymap()
  const session = useCoreSession()
  const { core, coreRef, startFailure, coreFailure, setCoreFailure, retryStart } = session
  const loaders = useListLoaders(core)
  const { loadHeadlines } = loaders
  const searchState = useSearch(core)
  const { query, results } = searchState
  const lists = useLibraryLists({ ...searchState, listLibrary })
  const { notes, books, tags, savedSearches, trash, templates, listsLoaded, setListsLoaded } = lists
  const { refresh, showWrites, authorshipChanged } = lists
  const [builtIn, setBuiltIn] = useState<string>()
  const [selected, setSelected] = useState<string>()
  useEffect(() => refuseTextDrops(window), [])
  const modes = useMode(lastState)
  const { mode, setMode } = modes
  const editorRef = useRef<EditorHandle | null>(null)
  const [editorHandle, setEditorHandle] = useState<EditorHandle | null>(null)
  const panesRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const focusRequest = useFocusRequest({ editorRef, titleRef, selected })
  const { requestFocus } = focusRequest
  const panes = usePanes({ editorRef, requestFocus, startFailure })
  const { focus, narrow, sidebarOff, sidebarShown, toggleSidebar } = panes
  const opening = useNoteOpening({ selected, editorRef, panesRef })
  const { title, opens, setTitle } = opening
  const tagInputRef = useRef<HTMLInputElement>(null)
  const [quickTagNote, setQuickTagNote] = useQuickTagNote(selected)
  const syncSnapshot = useSyncSnapshot()
  useEffect(() => startSyncStatus(), [])
  // Re-renders when the licence changes, so what is locked follows it.
  const editing = useEditing()
  useEffect(() => startLicence(), [])
  const licenceLink = useLicenceLink()
  const [changeNotice, setChangeNotice] = useState<string>()
  const [imageNotice, setImageNotice] = useState<string[]>()
  const updates = useUpdates()
  // The open note's Markdown mirrored for the preview; not App state, so typing renders only the preview.
  const [openText] = useState(() => textStore())
  const [activityOpen, setActivityOpen] = useState(false)
  const [sharing, setSharing] = useState<string>()
  useActivityMenu(() => setActivityOpen(true))
  const [graphOpen, setGraphOpen] = useState(false)
  const [graphFocus, setGraphFocus] = useState<string | undefined>(undefined)
  const restoreRef = useRef<ApplyRestore | null>(null)
  // A restored version, an accepted AI edit or a plugin write reaches the editor only while it
  // still shows the note it was made for.
  const applyToOpenNote = useStable((noteId: string, update: Uint8Array) => {
    if (editorRef.current?.noteId === noteId) restoreRef.current?.(update)
  })
  const [editorFind, setEditorFind] = useState<FindTarget | null>(null)
  const [previewFind, setPreviewFind] = useState<FindTarget | null>(null)
  // `main` hosts what runs once (the mirror, compaction); a window File > New Window opened does not (mainWindows.ts).
  const [label] = useState(currentWindowLabel)
  const primary = !isSecondaryLabel(label)
  useSyncEngine(core, label)
  // What this window's core says to the other windows, and hears from them (noteRelay.ts).
  const [relay] = useState(() => ({ link: relayLink(label) }))
  const [windowLists] = useState(() => {
    const link = listsLink(label)
    return { link, wrote: coalesced(() => link.send(), LISTS_WROTE_MS) }
  })
  const sidebarMenus = useRef<SidebarMenus | null>(null)
  const listDates = useEditorSetting('listDates')
  const scroll = useScrollEdges({ panesRef, mode, selected })
  const { previewPane } = scroll
  const palette = usePalette(editorRef)

  const saves = useSaveNotice({ core, coreRef, refresh })
  const { onSaveProblems } = saves

  // Callbacks that outlive a render (finished import, New Notebook) change view through the latest rules (`showLibrary`).
  const showLibraryRef =
    useRef<(next: Selection, options?: { clearFilter?: boolean }) => void>(undefined)

  const sheets = useSheets({ coreRef, refresh, showLibraryRef })
  const { backupsOpen, backupNotice, setBackupNotice, nextSheet, startImport, showBackups } = sheets

  const view = useLibraryView({ lastState, core, lists, search: searchState, selected })
  const { library, filter, workspace, inTrash, inTemplates, libraryBook, activeFilter } = view
  const [viewing, setViewing] = useImageViewer(
    editorRef,
    selected,
    editing && !inTrash && !inTemplates && !opening.switching,
  )
  const { workspaceNode, layouts, setLibrary, setFilter, setWorkspace, tree, counts } = view
  const { multiIds, selectedNote, selectedIsTemplate, agentWrites, boardShown, galleryShown } = view
  const { tableShown } = view
  const setImageSize = useCallback<SetImageSize>((source, size) => {
    editorRef.current?.setImageSize(source, size)
  }, [])
  const showImageMenu = useImageMenu(setImageSize)
  const viewChanges = useViewChanges({
    view,
    books,
    search: searchState,
    panes,
    setSelected,
    requestFocus,
    showLibraryRef,
  })

  useCoreStart(session, {
    primary,
    lists: windowLists,
    relay,
    refresh,
    nextSheet,
    onSaveProblems,
    showWrites,
    authorshipChanged,
    takeIn: opening.takeIn,
    setListsLoaded,
  })

  useSearchRuns(searchState, { scope: view.searchScope, inView: view.inView })
  const searchIndex = useSearchIndex(core, refresh)
  const merge = useExternalMerge({
    core,
    selected,
    inTrash,
    opens,
    editorRef,
    setTitle,
    refresh,
    patch: lists.patch,
    agentWrites,
  })

  useQuickCapture(core, refresh)
  const review = useHttpApi(core, applyToOpenNote)

  const shown = useShownWrites(core, agentWrites)

  useSaveOnHide(core)

  // The other main windows wrote to the library: this one loads its lists and the notes it holds again, as for a change from another process.
  useEffect(() => {
    const reload = coalesced(
      () => window.dispatchEvent(dbChanged(undefined, 'peer')),
      LISTS_RELOAD_MS,
    )
    const listening = windowLists.link.listen(reload)
    return () => void listening.then((stop) => stop())
  }, [windowLists])

  const open = useOpenNote({
    core,
    selected,
    setSelected,
    setBuiltIn,
    setChangeNotice,
    opening,
    lists,
    view,
    viewChanges,
    modes,
    editorRef,
    paletteFromEditor: palette.paletteFromEditor,
    requestFocus,
  })
  const { select } = open

  // Nothing is saved until the last state is restored, so a loading window never overwrites it.
  const [restored, setRestored] = useState(false)
  useWarmUp(core, restored, () => editorRef.current?.text() ?? '', view.listedIds)
  const mirror = useMarkdownMirror(core, restored && primary)
  const lastStateParts = useLastState({
    store: lastStateStore,
    saved: lastState,
    core,
    listsLoaded,
    restored,
    setRestored,
    view: {
      library,
      filter,
      workspace,
      inTrash,
      inTemplates,
      bookId: libraryBook?.id,
      activeFilter,
      mode,
      selected,
      workspaceId: workspaceNode?.id,
      layouts,
    },
    lists: { books, tags, notes, templates },
    query,
    setLibrary,
    setFilter,
    setWorkspace,
    select,
  })
  const { saveNow, preservePlace } = lastStateParts
  // The note keeps its cursor and scroll while the graph shows over it.
  const openGraph = useStable((nextFocus: string | undefined) => {
    preservePlace()
    setGraphFocus(nextFocus)
    setGraphOpen(true)
  })
  const closeGraph = useStable(() => {
    preservePlace()
    setGraphOpen(false)
  })
  useGraphCommand(openGraph)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [drafts] = useState(() => new Map<string, string>())
  const [desk, setDesk] = useState<'home' | 'files'>()
  const showAgentHistory = useStable(() => setHistoryOpen(true))
  const showHome = useStable(() => setDesk('home'))
  const [tasksOpen, setTasksOpen] = useState(false)
  const [target, setTarget] = useState<SourceTarget>()
  const openSource = async (row: SourceTarget) => {
    const source = notes.find((n) => n.id === row.noteId)
    if (!source || source.bookId !== row.bookId) return
    setTasksOpen(false)
    if (graphOpen && tasksOpen) closeGraph()
    if (inTrash || inTemplates || !view.listedSet.has(row.noteId)) {
      viewChanges.showLibrary(row.bookId ? { kind: 'book', id: row.bookId } : { kind: 'all' }, {
        clearFilter: true,
      })
    }
    if (mode === 'preview') setMode(modes.editorMode.current)
    if (await select(row.noteId, { keyboard: true })) setTarget(row)
  }
  useSourceJump(
    target,
    selected,
    opening.editorLoading || opening.switching,
    editorRef,
    storage.getSummaries,
  )

  useSaveAtTrialEnd(editing, core, saveNow)
  useQuitAndClose({
    core,
    coreRef,
    primary,
    saveNow,
    markShownSeen: shown.markShownSeen,
    flushListsNews: windowLists.wrote.flush,
    ...saves.held,
  })

  useNoteWindowChanges({ core, relay, lists, knownNotes: view.knownNotes })
  const rename = useTitleRename({ core, selected, setTitle, retitleListed: lists.retitleListed })
  const [calendarOpen, setCalendarOpen] = useState(false)
  const showCalendar = useStable(() => setCalendarOpen(true))
  const openDailyCalendar = core && listsLoaded ? showCalendar : undefined
  const making = useNoteMaking({
    core,
    editing,
    lists,
    view,
    searchState,
    modes,
    showLibrary: viewChanges.showLibrary,
    select,
    selected,
    setSelected,
    builtIn,
    setBuiltIn,
    setTitle,
    opens,
    editorRef,
    setChangeNotice,
    loadHeadlines,
  })
  const libraryChanges = useLibraryChanges({
    core,
    lists,
    view,
    showLibrary: viewChanges.showLibrary,
    showLibraryRef,
    setSelected,
    setChangeNotice,
  })
  const aiAccess = useAiAccess({
    core,
    editing,
    refresh,
    reloadStarted: lists.reloadStarted,
    reloadDone: lists.reloadDone,
    setChangeNotice,
    tree,
    counts,
  })
  const board = useBoardMoves({ view, editing, libraryChanges })
  const { setConfirm, dialog: confirmDialog } = useConfirm({
    trash,
    libraryChanges,
    setSelected,
  })
  const trashActions = useTrash({
    editing,
    trash,
    multiIds,
    loadHeadlines,
    setConfirm,
    changeBooks: libraryChanges.changeBooks,
    restoreNotes: libraryChanges.restoreNotes,
    setMulti: view.setMulti,
    setSelected,
  })
  const { showHistory, sheet: historySheet } = useNoteHistory({
    core,
    editing,
    selected,
    updatedAt: selectedNote?.updatedAt,
    inTrash,
    multiIds,
    title,
    books,
    select,
    applyToOpenNote,
  })
  const historyBarShown = useEditorSetting('historyBar')
  const countsShown = useEditorSetting('showCounts') && mode !== 'preview'
  const [editorCounts] = useState(() => countsStore())
  const outline = useOutline({
    panesRef,
    mode,
    selected: graphOpen ? undefined : selected,
    focus,
    editorRef,
    previewPane,
  })
  const authorshipShown = useEditorSetting('authorship')
  const ai = useAiEdits({
    core,
    selected,
    inTrash,
    applyToOpenNote,
    openNote: (id) => void select(id),
    allowAiAccess: aiAccess.allow,
    chooseNotebooks: aiAccess.pick,
  })
  useCliAppend(core, refresh, applyToOpenNote, dailySettings)
  const historyBar = useHistoryBar({
    core,
    noteId: selected,
    updatedAt: selectedNote?.updatedAt,
    text: openText,
    enabled: historyBarShown && !inTrash && multiIds === undefined,
    readOnly: !editing,
    onApply: applyToOpenNote,
    onRestored: () => editorRef.current?.focus(),
  })

  const authorship = useAuthorshipNotice({
    core,
    editing,
    selected,
    inTrash,
    multiIds,
    selectedIsTemplate,
    mode,
    setMode,
    editorMode: modes.editorMode,
    agentWrites,
    shown,
    editorRef,
    editorHandle,
    restoreRef,
    setChangeNotice,
  })
  const find = useFind({
    mode,
    noteOpen: !!core && selected !== undefined && !inTrash && !multiIds,
    editing,
    editor: editorFind,
    preview: previewFind,
  })
  const listedNotes = useMemo(() => [...notes, ...templates], [notes, templates])
  const exports = useExport(core)
  const tabs = useNoteTabs(label, view, selected, restored && listsLoaded, select, open.closeNote)
  const noteActions = useNoteActions({
    openTab: tabs.openTab,
    openBeside: tabs.openBeside,
    headlines: loadHeadlines,
    notes: listedNotes,
    tree,
    tags,
    selection: inTrash ? undefined : multiIds,
    duplicate: making.duplicate,
    history: showHistory,
    openWindow: open.openNoteWindow,
    exportNote: exports.exportNote,
    exportNotes: exports.exportNotes,
    copyFailed: (failure, code) => exports.setExportNotice({ failure, code }),
    move: libraryChanges.moveNotes,
    setPinned: libraryChanges.setNotesPinned,
    setStatus: board.setNotesStatus,
    stepStatus: boardShown && editing ? board.stepCards : undefined,
    addTag: libraryChanges.addTagToNotes,
    putTag: libraryChanges.putTagOnNotes,
    removeTag: libraryChanges.removeTagFromNotes,
    trash: libraryChanges.trashNotes,
    clearAuthorship: editing ? authorship.setClearing : undefined,
    shareWeb: setSharing,
    authored: (id) => agentWrites.view.authored.has(id),
  })

  const moveArea = (by: 1 | -1, from = areaOf(document.activeElement)) => {
    const targets = areaTargets(editorRef.current)
    const to = nextArea(from, by, (area) => targets[area] !== undefined)
    if (to) targets[to]?.()
  }
  usePaneTab(moveArea)
  useFocusRescue(() => editorRef.current)

  const toggleSidebarCommand = useSidebarMenu({ sidebarShown, toggleSidebar })
  useRequestedFocus(focusRequest)
  usePaletteKeyboard({
    editorRef,
    paletteDone: palette.paletteDone,
    openPalette: palette.openPalette,
  })
  const togglePreviewCommand = useModeSwitch({ ...modes, editorRef })
  useListLayoutFade(view.listView, view.shownLayout)

  const openNote = selected !== undefined && !inTrash && !multiIds ? selectedNote : undefined
  const plugins = usePlugins(core, {
    openNote: () => openNote,
    showNote: (id) => void select(id),
    applyUpdate: applyToOpenNote,
    editor: () => editorRef.current,
    importBook: () => libraryBook?.id ?? null,
    imported: () => {
      if (core) void refresh(core)
    },
  })
  const savedSearch = useSavedSearches({
    core,
    bookTree: view.sidebarTree,
    layouts,
    setLayouts: view.setLayouts,
    search: searchState,
    activeSearch: view.activeSearch,
    savedSearches,
    tags,
    workspaceNode,
    inTrash,
    inTemplates,
    editing,
    showLibrary: viewChanges.showLibrary,
    changeBooks: libraryChanges.changeBooks,
    setConfirm,
  })
  const listProps = useListProps({
    view,
    books,
    tags,
    setLayouts: view.setLayouts,
    search: searchState,
    editing,
    sidebarShown,
    toggleSidebar,
    changeQuery: viewChanges.changeQuery,
    clearSearch: viewChanges.clearSearch,
    startSearch: viewChanges.startSearch,
    openSearchFieldMenu: savedSearch.openSearchFieldMenu,
    newSavedSearch: savedSearch.newSavedSearch,
    select,
    create: making.create,
    noteActions,
    editNote: open.editNote,
    changeSelection: open.changeSelection,
  })
  const appCommands = useAppCommands({
    showInspectorTab: (tab) => {
      const on = editorSettings().outline
      const route = inspectorRoute({ on, room: outline.outlineRoom.fits && !focus })
      if (route === 'fallback') {
        if (tab === 'info') requestNoteInfo()
        else if (tab === 'history') void showHistory(selected)
        else if (!on)
          void changeEditorSettings({ outline: true }).catch(() =>
            console.warn('W_EDITOR_SETTINGS_SAVE_FAILED'),
          )
        return
      }
      outline.tab.show(tab, openNote?.id)
      if (route === 'open')
        void changeEditorSettings({ outline: true }).catch(() => {
          outline.tab.dropFocus()
          console.warn('W_EDITOR_SETTINGS_SAVE_FAILED')
        })
    },
    core,
    graphOpen,
    onCloseGraph: closeGraph,
    editing,
    query,
    selected,
    mode,
    setMode,
    builtIn,
    openNote,
    trash,
    settings: {
      syncScroll: scroll.syncScroll,
      historyBarShown,
      outlineShown:
        outline.outlineSetting && (!outline.outlineShown || outline.tab.active === 'outline'),
      authorshipShown,
      listDates,
    },
    view,
    panes,
    toggleSidebarCommand,
    togglePreviewCommand,
    open: tabs.notes.length && selected ? { ...open, closeNote: () => tabs.close(selected) } : open,
    viewChanges,
    making,
    openDailyCalendar,
    libraryChanges,
    board,
    trashActions,
    palette,
    find,
    mirror,
    updates,
    noteActions,
    plugins,
    changeLayout: listProps.changeLayout,
    startSearch: viewChanges.startSearch,
    saveSearch: savedSearch.saveSearch,
    runSavedSearch: savedSearch.runSavedSearch,
    editSavedSearch: savedSearch.sidebarEditSavedSearch,
    showAgentHistory: primary ? showAgentHistory : undefined,
    showDesk: setDesk,
    showTasks: () => setTasksOpen(true),
    askNotes: ai.askNotes,
    showBackups,
    exportAll: exports.exportAll,
    rebuildIndex: searchIndex.rebuildIndex,
    pickAiAccess: aiAccess.pick,
    setConfirm,
    setQuickTagNote,
    requestFocus,
    moveArea,
    editorRef,
    setImageSize,
  })
  const { commands } = appCommands
  const paletteLibrary = usePaletteLibrary({
    savedSearches,
    paletteOpen: palette.paletteOpen,
    notes,
    tree,
    tags,
    loadHeadlines,
  })
  const paletteBodySearch = usePaletteBodySearch({
    core,
    tree,
    tags,
    loadHeadlines,
  })
  const linkNotice = useAppDeepLinks({
    library,
    ready: restored && core !== undefined,
    core,
    coreRef,
    editing,
    commands,
    licenceLink,
    startImport,
    enqueueImport: sheets.enqueueImport,
    pluginImports: plugins,
    drops: sheets,
    showLibrary: viewChanges.showLibrary,
    showLibraryRef,
    select,
    openTrashed: trashActions.openTrashed,
    listedSet: view.listedSet,
    notes,
    templates,
    trash,
    inTrash,
  })
  const trashList = useTrashList({
    editing,
    trash,
    multiIds,
    trashAction: trashActions.trashAction,
    setConfirm,
  })
  const librarySidebar = useLibrarySidebar({
    headerAction: narrow ? listProps.sidebarToggle : undefined,
    core,
    editing,
    lists,
    view,
    viewChanges,
    libraryChanges,
    setNotesStatus: board.setNotesStatus,
    savedSearch,
    setConfirm,
    setExportNotice: exports.setExportNotice,
    exportBook: exports.exportBook,
    openPalette: palette.openPalette,
    create: making.create,
    openToday: making.openToday,
    openDailyCalendar,
    askEmptyTrash: trashList.askEmptyTrash,
    menus: sidebarMenus,
    graphOpen,
    onDesk: showHome,
    onAgentHistory: primary ? showAgentHistory : undefined,
    onOpenGraph: () => openGraph(undefined),
    onCloseGraph: closeGraph,
  })
  const workspaceGraphBookIds = useMemo(
    () => (workspaceNode ? [...bookWithDescendants(books, workspaceNode.id)] : undefined),
    [books, workspaceNode],
  )
  const openFromDesk = (id: string) => {
    const note = notes.find((n) => n.id === id)
    if (!note) return
    setDesk(undefined)
    if (graphOpen) closeGraph()
    if (inTrash || inTemplates || !view.listedSet.has(id))
      viewChanges.showLibrary(note.bookId ? { kind: 'book', id: note.bookId } : { kind: 'all' }, {
        clearFilter: true,
      })
    void select(id)
  }
  const headerMenus = useNoteHeaderMenus({
    tags,
    selected,
    changeBooks: libraryChanges.changeBooks,
    setExportNotice: exports.setExportNotice,
    sidebarFilter: librarySidebar.sidebarFilter,
    sidebarSelect: librarySidebar.sidebarSelect,
    sidebarRenameTag: librarySidebar.sidebarRenameTag,
    sidebarSetTagColor: librarySidebar.sidebarSetTagColor,
  })

  if (startFailure) return <StartFailure onRetry={retryStart} />

  return (
    <div
      className="window"
      onPointerDownCapture={panes.dismissSidebar}
      onFocusCapture={panes.dismissSidebar}
      data-focus={focus || undefined}
      data-ready={restored || undefined}
      data-sidebar-hidden={sidebarOff || undefined}
      data-narrow={narrow || undefined}
      data-board={boardShown || undefined}
      data-gallery={galleryShown || tableShown || undefined}
      data-graph={graphOpen || undefined}
    >
      <ToolTips />
      {review && core && (
        <Suspense fallback={null}>
          <AgentReviewDialog
            key={review.preview.id}
            preview={review.preview}
            core={core}
            editing={editing}
            onClose={review.close}
          />
        </Suspense>
      )}
      {historyOpen && core && (
        <Suspense fallback={null}>
          <AgentHistoryDialog
            core={core}
            notes={notes}
            books={books}
            onOpenNote={(id) => {
              setHistoryOpen(false)
              openFromDesk(id)
            }}
            onClose={() => setHistoryOpen(false)}
          />
        </Suspense>
      )}
      {desk && core && (
        <Suspense fallback={null}>
          <Desk
            key={workspaceNode?.id ?? ''}
            drafts={drafts}
            initial={desk}
            core={core}
            notes={notes}
            books={books}
            scope={workspaceGraphBookIds}
            workspace={workspaceNode ?? undefined}
            editing={editing}
            refresh={() => refresh(core)}
            apply={applyToOpenNote}
            close={() => setDesk(undefined)}
            open={openFromDesk}
            today={() => {
              setDesk(undefined)
              if (graphOpen) closeGraph()
              void making.openToday()
            }}
            tasks={() => {
              setDesk(undefined)
              setTasksOpen(true)
            }}
            source={(row) => {
              setDesk(undefined)
              if (graphOpen) closeGraph()
              void openSource(row)
            }}
          />
        </Suspense>
      )}
      {tasksOpen && core && (
        <Suspense fallback={null}>
          <TasksDialog
            editing={editing}
            applyToOpenNote={applyToOpenNote}
            onRefresh={() => refresh(core)}
            core={core}
            workspace={workspaceNode ?? undefined}
            onClose={() => setTasksOpen(false)}
            onOpen={(row) => void openSource(row)}
          />
        </Suspense>
      )}
      {librarySidebar.sidebar}
      {graphOpen ? (
        <Suspense fallback={null}>
          <GraphScreen
            editing={editing}
            searches={view.savedSearchQueries}
            summaries={view.liveById}
            core={core}
            sidebarToggle={sidebarOff ? listProps.sidebarToggle : undefined}
            initialFocus={graphFocus}
            workspaceName={workspaceNode?.name}
            workspaceBookIds={workspaceGraphBookIds}
            onOpenNote={(id, options) => {
              if (options?.newWindow) {
                void open.openNoteWindow(id)
                return
              }
              if (options?.source) void openSource(options.source)
              else void open.select(id)
            }}
            onClose={closeGraph}
          />
        </Suspense>
      ) : (
        <>
          <ListPane
            core={core}
            editing={editing}
            selected={selected}
            results={results}
            activeSearch={savedSearch.activeSearch}
            lists={lists}
            view={view}
            listProps={listProps}
            opening={opening}
            loaders={loaders}
            board={board}
            trashList={trashList}
            openTrashed={trashActions.openTrashed}
            making={making}
            sidebarMenus={sidebarMenus}
            applyToOpenNote={applyToOpenNote}
          />
          <NotePane
            tabs={tabs}
            onOpenSource={(source) => void openSource(source)}
            core={core}
            editing={editing}
            selected={selected}
            mode={mode}
            setMode={setMode}
            focus={focus}
            toggleFocus={panes.toggleFocus}
            results={results}
            tags={tags}
            view={view}
            open={open}
            opening={opening}
            rename={rename}
            making={making}
            libraryChanges={libraryChanges}
            board={board}
            trashActions={trashActions}
            setConfirm={setConfirm}
            noteActions={noteActions}
            headerMenus={headerMenus}
            outline={outline}
            lastState={lastStateParts}
            find={find}
            historyBar={historyBar}
            openPalette={() => palette.openPalette()}
            authorshipNotice={authorship.authorshipNotice}
            quickTagNote={quickTagNote}
            setQuickTagNote={setQuickTagNote}
            titleRef={titleRef}
            tagInputRef={tagInputRef}
            panesRef={panesRef}
            editorRef={editorRef}
            setEditorHandle={setEditorHandle}
            restoreRef={restoreRef}
            openText={openText}
            countsShown={countsShown}
            editorCounts={editorCounts}
            previewPane={previewPane}
            setEditorPane={scroll.setEditorPane}
            setPreviewPane={scroll.setPreviewPane}
            setEditorFind={setEditorFind}
            setPreviewFind={setPreviewFind}
            showImageMenu={showImageMenu}
            setViewing={setViewing}
            setAiEditing={ai.setAiEditing}
            suggester={ai.suggester}
            setSuggestNotice={ai.setSuggestNotice}
            setImageNotice={setImageNotice}
            setChangeNotice={setChangeNotice}
            loadHeadlines={loadHeadlines}
          />
        </>
      )}
      <LibraryDialogs
        health={{
          scope: workspaceGraphBookIds,
          openNote: openFromDesk,
          core,
          failedSaves: saves.failedSaves,
          mirror: mirror.status,
          sync: syncSnapshot,
          rebuild: searchIndex.rebuildIndex,
        }}
        sheets={sheets}
        tree={tree}
        library={library}
        editing={editing}
        syncCore={runsSync(label) ? core : undefined}
        syncSnapshot={syncSnapshot}
      />
      <WindowNotices
        save={saves.notice}
        backup={{
          code: backupNotice,
          backupsOpen,
          show: showBackups,
          dismiss: () => setBackupNotice(undefined),
        }}
        syncSnapshot={syncSnapshot}
        merge={
          merge && openNote && !graphOpen && !opening.switching && !historySheet
            ? {
                dismiss: merge.dismiss,
                review: () => {
                  void showHistory(openNote.id, merge.revisionId)
                  merge.dismiss()
                },
              }
            : undefined
        }
        exported={exports.notice}
        searchIndex={searchIndex.notice}
        mirror={mirror.notices}
        updates={updates.notice}
        change={{ code: changeNotice, dismiss: () => setChangeNotice(undefined) }}
        undoDropped={authorship.undoDroppedNotice}
        batch={libraryChanges.batchNotice}
        aiAccess={aiAccess.notice}
        coreFailure={{ code: coreFailure, dismiss: () => setCoreFailure(undefined) }}
        ai={ai.notice}
        images={{ code: imageNotice, dismiss: () => setImageNotice(undefined) }}
        link={
          <>
            {linkNotice}
            {core && primary && restored && (
              <TaskReminders
                core={core}
                bookId={workspaceNode?.id}
                onShow={() => setTasksOpen(true)}
              />
            )}
          </>
        }
        licence={licenceLink.notice}
        plugins={plugins.notice}
      />
      {calendarOpen && core && listsLoaded ? (
        <Suspense fallback={null}>
          <DailyCalendar
            notes={notes}
            books={books}
            templates={templates}
            editing={editing}
            workspaceIds={view.workspaceIds}
            onCancel={() => setCalendarOpen(false)}
            onConfirm={(choice) => {
              setCalendarOpen(false)
              if (graphOpen) closeGraph()
              void making.openDay(choice)
            }}
          />
        </Suspense>
      ) : null}
      <WindowSheets
        mirror={mirror.dialog}
        licence={licenceLink.dialog}
        plugins={plugins.sheet}
        noteActions={noteActions.dialog}
        templatePicker={making.templatePicker}
        palette={palette}
        paletteLibrary={paletteLibrary}
        paletteBodySearch={paletteBodySearch}
        commands={appCommands}
        pluginEntries={plugins.entries}
        noteOpen={openNote !== undefined}
        history={historySheet}
        ai={ai.sheet}
        viewing={viewing}
        closeViewer={() => setViewing(null)}
        aiAccess={aiAccess.dialog}
        clearAuthorship={authorship.clearDialog}
        shareWeb={
          core && sharing !== undefined ? (
            <Suspense fallback={null}>
              <ShareWebSheet core={core} noteId={sharing} onClose={() => setSharing(undefined)} />
            </Suspense>
          ) : null
        }
        activity={{ core, open: activityOpen, close: () => setActivityOpen(false) }}
        exported={exports.dialog}
        headerMenus={headerMenus.dialog}
        savedSearch={savedSearch.dialog}
        confirm={confirmDialog}
      />
    </div>
  )
}
