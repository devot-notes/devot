import { useEffect, useMemo, type KeyboardEvent, type RefObject } from 'react'
import { clamp } from '../../../core/clamp'
import type { BookNode } from '../../../core/books'
import { findBookNode } from '../../../core/workspace'
import type { NoteStatus, TagRecord } from '../../../core/storage'
import { bookActionShown, bookShortcut } from '../bookMenu'
import { commandMatches, heldCommandKey } from '../commands/registry'
import { isImeKey } from '../ime'
import type { CollapsibleSection } from '../sidebarSections'
import {
  agentFilter,
  below,
  filterRowOf,
  graphRow,
  libraryRow,
  sameFilter,
  searchRow,
  STATUSES,
  todayRow,
  unseenAgentsFilter,
  visibleRows,
  WORKSPACE_ROW,
  type Row,
  type Selection,
  type SidebarProps,
} from './model'
import type { Folds } from './useFolds'
import type { FilterRowTarget } from '../sourceMenu'
import type { Menus } from './useMenus'

const SIDEBAR_STEP = 'devot:sidebar-step'

export function stepSidebarRow(by: 1 | -1): void {
  window.dispatchEvent(new CustomEvent(SIDEBAR_STEP, { detail: by }))
}

/** The rows the arrow keys move between, the one tab stop among them, and the keys of each row. */
export function useRowKeys({
  props,
  folds,
  menus,
  rowElements,
  booksShown,
  allSelection,
  allKey,
  orderedTags,
}: {
  props: SidebarProps
  folds: Folds
  menus: Menus
  rowElements: RefObject<Map<string, HTMLElement>>
  booksShown: boolean
  allSelection: Selection
  allKey: string
  orderedTags: readonly TagRecord[]
}) {
  const { tree, selection } = props
  const ws = props.workspace
  const savedSearches = props.savedSearches ?? []
  const { collapsed, folded, toggle, toggleSection, sectionToggles } = folds
  const {
    editingSearch,
    editingTag,
    placed,
    runAction,
    openMenu,
    openFilterRowMenu,
    openTrashMenu,
    openAllNotesMenu,
  } = menus
  const rowList = useMemo(
    () => (booksShown ? visibleRows(tree, collapsed) : []),
    [tree, collapsed, booksShown],
  )

  // The arrow keys move through every row in the order shown, and the sidebar is one tab stop: the row of the view shown.
  const top: Row[] = [
    libraryRow(allSelection),
    ...(props.onDesk ? [{ key: 'desk', shows: { desk: true } } as Row] : []),
    ...(props.onOpenGraph ? [graphRow()] : []),
    ...(props.unseenAgents && props.unseenAgents.count > 0
      ? [filterRowOf(unseenAgentsFilter(props.unseenAgents.noteIds))]
      : []),
    ...(ws || !props.onOpenToday ? [] : [todayRow()]),
    ...(ws ? [] : [filterRowOf({ kind: 'pinned' }), libraryRow({ kind: 'templates' })]),
  ]
  const rowOrder: Row[] = [
    ...top,
    ...rowList.map((n) => libraryRow({ kind: 'book', id: n.id })),
    ...(folded.has('status')
      ? []
      : STATUSES.map((s) => filterRowOf({ kind: 'status', status: s.status }))),
    ...(folded.has('searches')
      ? []
      : savedSearches.flatMap((s) => (s.id === editingSearch ? [] : [searchRow(s.id)]))),
    ...(folded.has('tags')
      ? []
      : orderedTags.flatMap((tag) =>
          tag.id === editingTag ? [] : [filterRowOf({ kind: 'tag', tagId: tag.id })],
        )),
    ...(folded.has('agents') ? [] : (props.agents ?? []).map((a) => filterRowOf(agentFilter(a)))),
    ...(ws ? [] : [libraryRow({ kind: 'trash' })]),
  ]
  const lastTag = props.searchTagIds?.at(-1)
  const shownKey = props.graphOpen
    ? graphRow().key
    : props.activeSearch
      ? searchRow(props.activeSearch).key
      : props.filter
        ? filterRowOf(props.filter).key
        : lastTag
          ? filterRowOf({ kind: 'tag', tagId: lastTag }).key
          : libraryRow(selection ?? { kind: 'all' }).key
  // Collapsing a branch keeps its selection. Return to the visible parent
  // when tabbing back instead of jumping to the top of a large library.
  const visible = rowOrder.some((r) => r.key === shownKey)
  const parent =
    !visible && booksShown && selection?.kind === 'book' && shownKey === libraryRow(selection).key
      ? rowList.find((row) => collapsed.has(row.id) && findBookNode(row.children, selection.id))
      : undefined
  const currentKey = parent ? libraryRow({ kind: 'book', id: parent.id }).key : shownKey
  const tabStop = visible || parent ? currentKey : allKey
  const rowProps = (key: string) => ({
    'data-sidebar-row': key,
    tabIndex: key === tabStop ? 0 : -1,
    ref: (el: HTMLElement | null) => {
      if (el) rowElements.current.set(key, el)
      else rowElements.current.delete(key)
    },
  })

  /** All Notes or a notebook shows without a filter, the Trash shows (a filter does not apply there), and a filter row turns its filter on. */
  const arrive = (row: Row, focusRow = true) => {
    if (focusRow) rowElements.current.get(row.key)?.focus()
    if ('desk' in row.shows || 'today' in row.shows || 'graph' in row.shows) return
    if ('search' in row.shows) return props.onRunSavedSearch?.(row.shows.search)
    if ('selection' in row.shows) {
      const { selection: next } = row.shows
      return props.onSelect(next, { clearFilter: next.kind !== 'trash' })
    }
    if (!sameFilter(props.filter, row.shows.filter)) props.onFilter(row.shows.filter)
  }

  const sectionOf = (key: string): CollapsibleSection | undefined => {
    if (key === allKey) return
    if (key.startsWith('book:')) return 'books'
    if (key.startsWith('status:')) return 'status'
    if (key.startsWith('search:')) return 'searches'
    if (key.startsWith('tag:')) return 'tags'
    if (key.startsWith('agent:')) return 'agents'
    return undefined
  }
  const enterSection = (section: CollapsibleSection) => {
    if (folds.reopen(`section:${section}`)) return true
    const row = rowOrder.find((r) => sectionOf(r.key) === section)
    if (!row) return false
    arrive(row)
    return true
  }

  const onRowsKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isImeKey(event.nativeEvent)) return
    const key = event.target instanceof HTMLElement ? event.target.dataset['sidebarRow'] : undefined
    const fixed =
      key === allKey ||
      key === WORKSPACE_ROW ||
      key === 'desk' ||
      key === 'graph' ||
      key === 'today' ||
      key === 'unseen' ||
      key === 'pinned' ||
      key === 'templates' ||
      key === 'trash' ||
      key?.startsWith('status:') === true
    if (
      key !== undefined &&
      ws &&
      (commandMatches('sidebar.workspaceUpFromAnyRow', event) ||
        (fixed && commandMatches('sidebar.workspaceUp', event)))
    ) {
      event.preventDefault()
      return props.onWorkspaceUp?.()
    }
    if (
      key !== undefined &&
      (key === allKey || key === 'pinned' || key === 'trash' || key.startsWith('status:')) &&
      commandMatches('sidebar.rowMenu', event)
    ) {
      event.preventDefault()
      const at = below(event.target as Element)
      if (key === allKey) return void openAllNotesMenu(at)
      if (key === 'trash') return void openTrashMenu(at)
      const filter: FilterRowTarget['filter'] =
        key === 'pinned'
          ? { kind: 'pinned' }
          : { kind: 'status', status: key.slice('status:'.length) as NoteStatus }
      return void openFilterRowMenu(key, filter, at)
    }
    if (key === undefined || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return
    const section = sectionOf(key)
    if (section && event.key === 'ArrowLeft') {
      event.preventDefault()
      toggleSection(section, false)
      sectionToggles.current.get(section)?.focus()
      return
    }
    const at = rowOrder.findIndex((r) => r.key === key)
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault()
      // One row of overlap. Keep paging within the scrollable rows so
      // reaching the end of a long tag list never opens the Trash.
      const first = top.length
      const last = rowOrder.length - (ws ? 1 : 2)
      const down = event.key === 'PageDown'
      if (first > last || (down ? at >= last : at <= first)) return
      const height = event.currentTarget.querySelector('.sidebar-scroll')?.clientHeight ?? 0
      const rowHeight = rowElements.current.get(key)?.offsetHeight
      const step = rowHeight ? Math.max(1, Math.floor(height / rowHeight) - 1) : 1
      const target =
        at < first ? first : at > last ? last : clamp(at + (down ? step : -step), first, last)
      const to = rowOrder[target]
      if (to && to.key !== key) arrive(to)
      return
    }
    const moves: Record<string, Row | undefined> = {
      ArrowDown: rowOrder[at + 1],
      ArrowUp: rowOrder[at - 1],
      Home: rowOrder[0],
      End: rowOrder[rowOrder.length - 1],
    }
    if (!Object.hasOwn(moves, event.key)) return
    event.preventDefault()
    if (ws && at === 0 && event.key === 'ArrowUp') {
      return rowElements.current.get(WORKSPACE_ROW)?.focus()
    }
    const to = moves[event.key]
    if (to !== undefined && to.key !== key) arrive(to)
  }
  useEffect(() => {
    const onStep = (e: Event) => {
      const by = (e as CustomEvent<unknown>).detail
      if (by !== 1 && by !== -1) return
      const steppable = rowOrder.filter(
        (r) => !('desk' in r.shows) && !('today' in r.shows) && !('graph' in r.shows),
      )
      const to = steppable[steppable.findIndex((r) => r.key === currentKey) + by]
      if (to !== undefined) arrive(to, false)
    }
    window.addEventListener(SIDEBAR_STEP, onStep)
    return () => window.removeEventListener(SIDEBAR_STEP, onStep)
  })

  const onKey = (event: KeyboardEvent, node: BookNode) => {
    if (event.target !== event.currentTarget || isImeKey(event.nativeEvent)) return
    if (heldCommandKey(event)) return event.preventDefault()
    const open = node.children.length > 0 && !collapsed.has(node.id)
    const go = (target: BookNode | undefined) => {
      if (!target) return
      event.preventDefault()
      arrive(libraryRow({ kind: 'book', id: target.id }))
    }
    const plain = !(event.altKey || event.metaKey || event.ctrlKey || event.shiftKey)
    if (plain && event.key === 'ArrowRight') {
      event.preventDefault()
      if (folds.reopen(`book:${node.id}`)) return
      if (node.children.length > 0 && !open) toggle(node.id, true)
      else if (open) go(node.children[0])
      return
    }
    if (plain && event.key === 'ArrowLeft') {
      // A closed root goes up to the section, just like a tag.
      if (!open && !node.parentId) return
      event.preventDefault()
      if (open) toggle(node.id, false)
      else if (ws && node.parentId === ws.book.id) arrive(libraryRow(allSelection))
      else if (node.parentId) go(rowList.find((n) => n.id === node.parentId))
      return
    }
    if (commandMatches('sidebar.rowMenu', event)) {
      event.preventDefault()
      const at = below(event.currentTarget.querySelector(':scope > .book-row'))
      return void openMenu(node, at)
    }
    const action = bookShortcut(event)
    if (action) {
      event.preventDefault()
      const target = placed(node)
      if (bookActionShown(action, target)) runAction(action, target)
    } else if (plain && event.key === ' ') {
      event.preventDefault()
      if (!event.repeat) go(node)
    }
  }

  return { rowProps, arrive, enterSection, onRowsKey, onKey, bookRows: rowList }
}

export type RowKeys = ReturnType<typeof useRowKeys>
