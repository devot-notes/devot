import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { findBookNode, workspaceParents } from '../../core/workspace'
import { t } from './i18n'
import { invoke } from './ipc'
import { useKeymap } from './commands/shortcutSettings'
import { orderTagsWithPinned, PINNED_TAGS_KEY, readPinnedTags, togglePinnedTag } from './pinnedTags'
import { watchScrollEdges } from './scrollEdge'
import { Icon } from './icons/Icon'
import { usePaneResize } from './paneResize'
import { SIDEBAR_PANE } from './paneWidth'
import { SidebarFooter } from './SidebarFooter'
import { slideIn } from './reveal'
import { useRowMotion } from './rowMotion'
import { currentSectionStore } from './sidebarSections'
import { bookNode } from './sidebar/bookTree'
import { sidebarDialogs } from './sidebar/dialogs'
import { agentsSection, filterRow, tagsSection } from './sidebar/filterSections'
import {
  format,
  libraryRow,
  STATUSES,
  unseenAgentsFilter,
  type Selection,
  type SidebarProps,
} from './sidebar/model'
import { savedSearchesSection } from './sidebar/savedSearches'
import { sectionHeader } from './sidebar/sectionHeader'
import { SidebarFinder, type FinderHandle } from './sidebar/SidebarFinder'
import { useDrops } from './sidebar/useDrops'
import { useFolds } from './sidebar/useFolds'
import { keepFocusOnMenu, useMenus } from './sidebar/useMenus'
import { useRowKeys } from './sidebar/useRowKeys'
import { useRowElements, type SidebarView } from './sidebar/view'
import { workspaceTitle } from './sidebar/workspaceTitle'
import { useLocale } from './liveLocale'

export { agentFilter, STATUSES } from './sidebar/model'
export type { Selection, SidebarMenus, SidebarSavedSearch, SidebarWorkspace } from './sidebar/model'
export { stepSidebarRow } from './sidebar/useRowKeys'

// More than two full 4K-height screens of standard sidebar rows.
const MAX_ANIMATED_ROWS = 256

/** Renders again only when its props change: its owner keeps them the same while nothing it shows changes (typing in a note renders no sidebar). */
export const Sidebar = memo(function Sidebar(props: SidebarProps) {
  const locale = useLocale()
  useKeymap()
  const { width: sidebarWidth, edge: resizeEdge } = usePaneResize(SIDEBAR_PANE)
  const { tree, selection, renaming } = props
  const ws = props.workspace
  const allSelection: Selection = ws ? { kind: 'book', id: ws.book.id } : { kind: 'all' }
  const allKey = libraryRow(allSelection).key
  const finder = useRef<FinderHandle>(null)
  const nav = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => (scroller.current ? watchScrollEdges(scroller.current) : undefined), [])
  const shownWorkspace = useRef(ws?.book.id)
  useEffect(() => {
    const before = shownWorkspace.current
    shownWorkspace.current = ws?.book.id
    if (before === ws?.book.id || !nav.current) return
    const deeper =
      ws !== undefined && (before === undefined || ws.parents.some((p) => p.id === before))
    slideIn(
      nav.current.querySelectorAll(':scope > :is(.sidebar-workspace, .sources, .sidebar-scroll)'),
      deeper ? 1 : -1,
    )
  })
  const [pinnedTagList, setPinnedTagList] = useState<string[]>(() =>
    readPinnedTags(props.pinnedTagStore),
  )
  useEffect(() => {
    if (props.pinnedTagStore !== undefined) return
    const sync = (e: StorageEvent) => {
      if (e.key === PINNED_TAGS_KEY || e.key === null) setPinnedTagList(readPinnedTags())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [props.pinnedTagStore])
  const pinnedTags = useMemo(() => new Set(pinnedTagList), [pinnedTagList])
  const orderedTags = useMemo(
    () => orderTagsWithPinned(props.tags, pinnedTags),
    [props.tags, pinnedTags],
  )
  const onTogglePinTag = (id: string) => setPinnedTagList(togglePinnedTag(id, props.pinnedTagStore))
  const sections = useMemo(() => props.sectionStore ?? currentSectionStore(), [props.sectionStore])
  const folds = useFolds(sections)
  const { folded, revealed } = folds
  const drops = useDrops(props, folds.collapsed)
  const elements = useRowElements()
  const { rowElements } = elements
  const menus = useMenus({
    props,
    toggle: folds.toggle,
    rowElements,
    allSelection,
    allKey,
    pinnedTagIds: pinnedTags,
    onTogglePinTag,
  })
  const { editing, rowMenuTarget, openAllNotesMenu, openTrashMenu } = menus
  const trashDrop = drops.noteTarget('trash', props.onTrashNotes, true)
  const selectedBook = selection?.kind === 'book' ? selection.id : undefined
  const nameEditing = editing ?? renaming
  const booksShown = !folded.has('books')
  // The list header can start a rename even when the sidebar branch is
  // folded. Mount the field before paint, only if it belongs to this workspace.
  useLayoutEffect(() => {
    if (
      nameEditing === undefined ||
      nameEditing === ws?.book.id ||
      elements.rows.current.has(nameEditing)
    )
      return
    if (!findBookNode(tree, nameEditing)) return
    folds.revealPath(
      'books',
      workspaceParents(tree, nameEditing).map((parent) => parent.id),
    )
  }, [nameEditing, ws?.book.id, tree, elements.rows, folds])
  const keys = useRowKeys({
    props,
    folds,
    menus,
    rowElements,
    booksShown,
    allSelection,
    allKey,
    orderedTags,
  })
  const { rowProps, onRowsKey, bookRows } = keys
  // Row reordering reads every mounted row twice. Bound that work to small
  // sidebars; individual disclosure and selection feedback stay independent.
  const motionKeys = useMemo(() => {
    const tags = folded.has('tags') ? [] : orderedTags
    const searches = folded.has('searches') ? [] : (props.savedSearches ?? [])
    if (bookRows.length + tags.length + searches.length > MAX_ANIMATED_ROWS) return []
    return [
      ...bookRows.map((n) => `book:${n.id}`),
      ...searches.map((s) => `search:${s.id}`),
      ...tags.map((tag) => `tag:${tag.id}`),
    ]
  }, [bookRows, orderedTags, props.savedSearches, folded])
  // A change of visible rows due to a fold already has its own animation.
  const motionScope = JSON.stringify([
    ws?.book.id,
    booksShown,
    folded.has('tags'),
    folded.has('searches'),
    folds.collapsed.size,
  ])
  useRowMotion(() => nav.current, 'data-motion-key', motionKeys, motionScope, 'slide')
  const view: SidebarView = {
    locale,
    props,
    folds,
    drops,
    menus,
    keys,
    elements,
    selectedBook,
    nameEditing,
    pinnedTags,
    orderedTags,
  }

  return (
    <nav
      ref={nav}
      className="sidebar"
      data-devot-part="sidebar"
      data-workspace={ws ? '' : undefined}
      aria-label={t('sidebar.label')}
      style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
      onKeyDown={(event) => {
        onRowsKey(event)
        if (!event.defaultPrevented) finder.current?.onKey(event)
      }}
    >
      {/* The traffic lights sit here; the bar drags the window. */}
      <div className="titlebar" data-devot-part="sidebar-titlebar" data-tauri-drag-region>
        {props.headerAction}
      </div>
      {ws ? workspaceTitle(view, ws) : null}
      {/* Changing workspace or naming a notebook must uncover the normal rows before focus moves. */}
      <SidebarFinder key={JSON.stringify([ws?.book.id, nameEditing])} ref={finder} view={view} />
      <ul className="sources">
        <li>
          <button
            type="button"
            {...rowProps(allKey)}
            className={`source${rowMenuTarget === allKey ? ' menu-target' : ''}`}
            aria-current={
              !props.graphOpen &&
              (ws ? selectedBook === ws.book.id : selection?.kind === 'all') &&
              props.filter === null
            }
            onClick={() => props.onSelect(allSelection, { clearFilter: true })}
            onMouseDown={keepFocusOnMenu}
            onContextMenu={(e) => {
              e.preventDefault()
              void openAllNotesMenu()
            }}
          >
            <Icon name="notes.all" size="md" />
            <span className="source-label" dir="auto">
              {t('sidebar.allNotes')}
            </span>
            <span className="source-count">{format(props.total)}</span>
          </button>
        </li>
        {props.onDesk && (
          <li>
            <button type="button" {...rowProps('desk')} className="source" onClick={props.onDesk}>
              <Icon name="phone.book.inbox" size="md" />
              <span className="source-label" dir="auto">
                {t('desk.title')}
              </span>
            </button>
          </li>
        )}
        {props.onOpenGraph ? (
          <li>
            <button
              type="button"
              {...rowProps('graph')}
              className="source"
              aria-current={props.graphOpen ? true : undefined}
              onClick={props.onOpenGraph}
            >
              <Icon name="notes.graph" size="md" />
              <span className="source-label" dir="auto">
                {t('sidebar.graph')}
              </span>
            </button>
          </li>
        ) : null}
        {props.unseenAgents && props.unseenAgents.count > 0 ? (
          <li className="unseen-source">
            {filterRow(
              view,
              unseenAgentsFilter(props.unseenAgents.noteIds),
              'notebook.ai',
              t('sidebar.unseenChanges'),
              props.unseenAgents.count,
              'agent-row unseen-row',
              undefined,
              true,
            )}
            <button
              type="button"
              className="tool tool-small unseen-settle"
              aria-label={t('sidebar.markAllRead')}
              title={t('sidebar.markAllRead')}
              onClick={props.onMarkAllAgentWritesSeen}
            >
              <Icon name="check" size="xs" />
            </button>
          </li>
        ) : null}
        {ws ? null : (
          <>
            {props.onOpenToday ? (
              <li className="daily-source">
                <button
                  type="button"
                  {...rowProps('today')}
                  className="source"
                  onClick={props.onOpenToday}
                >
                  <Icon name="notes.today" size="md" />
                  <span className="source-label" dir="auto">
                    {t('sidebar.today')}
                  </span>
                </button>
                {props.onOpenDailyCalendar ? (
                  <button
                    type="button"
                    className="tool tool-small"
                    aria-label={t('sidebar.dailyCalendar')}
                    aria-haspopup="dialog"
                    title={t('sidebar.dailyCalendar')}
                    onClick={props.onOpenDailyCalendar}
                  >
                    <Icon name="popup.chevron" size="xs" />
                  </button>
                ) : null}
              </li>
            ) : null}
            <li>
              {filterRow(
                view,
                { kind: 'pinned' },
                'notes.pinned',
                t('sidebar.pinned'),
                props.pinnedCount,
              )}
            </li>
            <li>
              <button
                type="button"
                {...rowProps('templates')}
                className="source"
                aria-current={selection?.kind === 'templates'}
                onClick={() => props.onSelect({ kind: 'templates' })}
              >
                <Icon name="templates" size="md" />
                <span className="source-label" dir="auto">
                  {t('sidebar.templates')}
                </span>
                <span className="source-count">{format(props.templatesCount)}</span>
              </button>
            </li>
          </>
        )}
      </ul>
      <div ref={scroller} className="sidebar-scroll">
        {sectionHeader(
          view,
          'books',
          'notebooks-heading',
          t('sidebar.notebooks'),
          'books-tree',
          <>
            <button
              type="button"
              className="tool tool-small"
              aria-label={t('sidebar.searchNotebooks')}
              title={t('sidebar.searchNotebooks')}
              onClick={props.onSearchBooks}
            >
              <Icon name="search" size="sm" />
            </button>
            <button
              type="button"
              className="tool tool-small section-tool-persistent"
              aria-label={t('book.new')}
              title={t('book.new')}
              onClick={() => props.onCreateBook?.(ws?.book.id ?? null)}
              disabled={!props.onCreateBook}
            >
              <Icon name="notebook.new" size="sm" />
            </button>
          </>,
          true,
        )}
        {booksShown ? (
          <ul
            id="books-tree"
            className="books"
            role="tree"
            aria-labelledby="notebooks-heading"
            ref={revealed('section:books')}
          >
            {tree.map((node, index) => bookNode(view, node, index, tree.length))}
          </ul>
        ) : null}
        {sectionHeader(
          view,
          'status',
          'statuses-heading',
          t('sidebar.statuses'),
          'statuses-list',
          null,
        )}
        {folded.has('status') ? null : (
          <ul
            id="statuses-list"
            className="sources"
            aria-labelledby="statuses-heading"
            ref={revealed('section:status')}
          >
            {STATUSES.map((s) => (
              <li key={s.status}>
                {filterRow(
                  view,
                  { kind: 'status', status: s.status },
                  s.icon,
                  t(s.label),
                  props.statusCounts.get(s.status) ?? 0,
                  `status-${s.status}`,
                )}
              </li>
            ))}
          </ul>
        )}
        {savedSearchesSection(view)}
        {tagsSection(view)}
        {agentsSection(view)}
      </div>
      {ws ? null : (
        <ul className="sources trash-source">
          <li>
            <button
              type="button"
              {...rowProps('trash')}
              {...trashDrop.handlers}
              className={`source${trashDrop.className}${rowMenuTarget === 'trash' ? ' menu-target' : ''}`}
              aria-current={selection?.kind === 'trash'}
              onClick={() => props.onSelect({ kind: 'trash' })}
              onMouseDown={keepFocusOnMenu}
              onContextMenu={(e) => {
                e.preventDefault()
                void openTrashMenu()
              }}
            >
              <Icon name="trash" size="md" />
              <span className="source-label" dir="auto">
                {t('sidebar.trash')}
              </span>
              <span className="source-count">{format(props.trashCount)}</span>
            </button>
          </li>
        </ul>
      )}
      <button
        type="button"
        className="source"
        onClick={() => {
          void invoke('settings_open_ai_setup').catch(() => console.warn('W_SETTINGS_OPEN_FAILED'))
        }}
      >
        <Icon name="notebook.ai" size="md" />
        <span className="source-label">{t('integrations.guide')}</span>
      </button>
      <SidebarFooter />
      {sidebarDialogs(view)}
      <div className="sidebar-resize" aria-label={t('sidebar.resize')} {...resizeEdge} />
    </nav>
  )
})
