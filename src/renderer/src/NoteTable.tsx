import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react'
import type { NoteSummary, TagRecord } from '../../core'
import { clamp } from '../../core/clamp'
import { errorCode } from '../../core/errors'
import { validPropertyKey, type PropertyType, type PropertyValue } from '../../core/propertyTypes'
import { compareNames } from '../../core/sort'
import { commandMatches, heldCommandKey } from './commands/registry'
import { useContextMenu, type MenuGroups, type MenuPoint } from './contextMenu'
import { useEditorSetting } from './editorSettings'
import { localStore } from './localStore'
import { fullDate, rowDate } from './format'
import { displayTitle, useHeadlines, type HeadlineLoader } from './headlines'
import { currentLocale, format, t, type MessageKey } from './i18n'
import { Icon } from './icons/Icon'
import {
  selectAll,
  selectRange,
  selectStep,
  selectToggle,
  type ListSelection,
} from './listSelection'
import { listEmpty, type ListEmptyKind } from './listEmpty'
import { ListEmptyContent } from './ListEmptyContent'
import { ListHeader } from './ListHeader'
import { useNow } from './useNow'
import { STATUS_ICONS } from './NoteRow'
import { usePaneResize } from './paneResize'
import { BOARD_PANE } from './paneWidth'
import { useStable } from './stable'
import { tagColorClass, tagColorStyle } from './tagColorStyle'
import { TagDot } from './TagDot'
import {
  NO_SETTINGS,
  STATUS_FILTERS,
  withTableFields,
  applyColumnLayout,
  arrangeTableColumns,
  editText,
  moveTableColumn,
  parseCell,
  propertyColumnId,
  tableColumns,
  tableRows,
  tableSettingsStore,
  tableValue,
  withFilteredProperties,
  withFilter,
  type TableColumn,
  type TableFilter,
  type TableSettings,
} from './table'
import { TableOptions, TableConditions, columnName, filterLabel, typeLabel } from './TableOptions'
import {
  ROW_HEIGHT,
  columnOffset,
  nextTableCell,
  sameTableView,
  tableSlots,
  tableView,
  type TableCell as Cell,
} from './tableWindow'
import { useLocale } from './liveLocale'
import { useTableProperties, PROPERTY_BATCH, type PropertyLoader } from './useTableProperties'

export type { PropertyLoader } from './useTableProperties'

export interface NoteTableProps {
  view: string
  title: string
  scope?: string | undefined
  icon?: ReactNode
  onTitleMenu?: ((at: MenuPoint) => void) | undefined
  leading?: ReactNode
  onCreate: (() => void) | undefined
  filter?: ReactNode
  sort?: { label: string; chip: string; onOpen: (anchor: HTMLElement) => void }
  sortButtonRef?: Ref<HTMLButtonElement>
  layout?: ReactNode
  /** The notes the view lists, in its order (pinned first). */
  notes: readonly NoteSummary[]
  tags: ReadonlyMap<string, TagRecord>
  books?: readonly { id: string; name: string }[]
  fittedWidth: number
  selected: string | undefined
  opening?: string | undefined
  onSelect: (id: string) => void
  selection?: ListSelection | undefined
  onSelection?: (next: ListSelection | undefined) => void
  onRows?: (ids: string[], complete: boolean) => void
  onMenu?: (id: string, at?: MenuPoint) => void
  onFind?: () => void
  headlines?: HeadlineLoader | undefined
  properties: PropertyLoader | undefined
  /** Writes a cell; undefined while notes are read-only. */
  onWrite: ((id: string, key: string, value: PropertyValue) => Promise<void>) | undefined
  empty?: ListEmptyKind | undefined
  onSearchAll?: (() => void) | undefined
  editing?: boolean
  capped?: boolean | undefined
}

type MenuAction =
  | 'sortAscending'
  | 'sortDescending'
  | 'clearSort'
  | TableFilter
  | 'clearFilter'
  | 'first'
  | 'hide'
  | 'showAll'

interface MenuTarget {
  view: string
  column: TableColumn
  settings: TableSettings
  canMove: boolean
}

const sortedAs = (target: MenuTarget, descending: boolean) =>
  target.settings.sort?.column === target.column.id &&
  target.settings.sort.descending === descending
const filteredAs = (target: MenuTarget, filter: TableFilter) =>
  target.settings.filters[target.column.id] === filter
const isCheckbox = (target: MenuTarget) =>
  target.column.id === 'field:pinned' ||
  ('type' in target.column && target.column.type === 'checkbox')

const COLUMN_MENU: MenuGroups<MenuAction, MenuTarget> = [
  [
    {
      action: 'sortAscending',
      label: 'table.sortAscending',
      checked: (target) => sortedAs(target, false),
    },
    {
      action: 'sortDescending',
      label: 'table.sortDescending',
      checked: (target) => sortedAs(target, true),
    },
    {
      action: 'clearSort',
      label: 'table.clearSort',
      shown: (target) => target.settings.sort?.column === target.column.id,
    },
  ],
  [
    {
      action: 'filled',
      label: 'table.filterFilled',
      shown: (target) => !isCheckbox(target),
      checked: (target) => filteredAs(target, 'filled'),
    },
    {
      action: 'empty',
      label: (target) => filterLabel(target.column, 'empty'),
      shown: (target) => !isCheckbox(target),
      checked: (target) => filteredAs(target, 'empty'),
    },
    {
      action: 'checked',
      label: (target) => filterLabel(target.column, 'checked'),
      shown: isCheckbox,
      checked: (target) => filteredAs(target, 'checked'),
    },
    {
      action: 'unchecked',
      label: (target) => filterLabel(target.column, 'unchecked'),
      shown: isCheckbox,
      checked: (target) => filteredAs(target, 'unchecked'),
    },
    ...STATUS_FILTERS.map((action) => ({
      action,
      label: (target: MenuTarget) => filterLabel(target.column, action),
      shown: (target: MenuTarget) => target.column.id === 'field:status',
      checked: (target: MenuTarget) => filteredAs(target, action),
    })),
    {
      action: 'clearFilter',
      label: 'table.clearFilter',
      shown: (target) => target.settings.filters[target.column.id] !== undefined,
    },
  ],
  [
    { action: 'first', label: 'table.first', shown: (target) => target.canMove },
    {
      action: 'hide',
      label: 'table.hideColumn',
      shown: (target) => target.column.id !== 'field:title',
    },
    {
      action: 'showAll',
      label: 'table.showAllColumns',
      shown: (target) => target.settings.hidden.length > 0,
    },
  ],
]

const writeMessage = (e: unknown): MessageKey =>
  errorCode(e) === 'E_FRONT_MATTER_INVALID' ? 'table.frontMatterInvalid' : 'table.writeFailed'

/** A YYYY-MM-DD date as the UI's locale writes it, read as a calendar day (no time zone). */
function dayText(value: string, formatter: Intl.DateTimeFormat): string {
  const [year, month, day] = value.split('-').map(Number)
  try {
    return formatter.format(Date.UTC(year!, month! - 1, day!))
  } catch {
    return value
  }
}

interface Editing {
  initialText: string
  id: string
  key: string
  type: PropertyType
  text: string
}

/**
 * The view's notes as a table: the note fields, then a column for each front matter property they
 * hold, typed by its values. A column's header sorts and filters; a property cell edits in place and
 * writes the note's front matter. Only the rows near the part that shows render.
 */
export const NoteTable = memo(function NoteTable(props: NoteTableProps) {
  useLocale()
  const { notes, selected, onSelect, onWrite, selection, onSelection, onRows } = props
  const locale = currentLocale()
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }),
    [locale],
  )
  const collator = useMemo(
    () => ({ compare: (a: string, b: string) => compareNames(a, b, locale) }),
    [locale],
  )
  const store = useMemo(() => tableSettingsStore(localStore()), [])
  useEffect(() => store.forgetSearches(), [store])
  const initial = useMemo(() => withTableFields(store.load(props.view)), [store, props.view])
  const [settingsOf, setSettingsOf] = useState<{ view: string; settings: TableSettings }>()
  const settings = settingsOf?.view === props.view ? settingsOf.settings : initial
  const changeSettings = useStable((next: TableSettings) => {
    store.save(props.view, next)
    setSettingsOf({ view: props.view, settings: next })
  })
  const { properties, patch, ready, loaded, failed, retry } = useTableProperties(
    props.properties,
    notes,
  )
  const loading = !failed && loaded < notes.length
  const noteTags = useCallback(
    (note: NoteSummary) =>
      note.tagIds
        .flatMap((id) => {
          const tag = props.tags.get(id)
          return tag === undefined ? [] : [tag]
        })
        .sort((a, b) => compareNames(a.name, b.name, locale)),
    [props.tags, locale],
  )
  const tagNames = useCallback(
    (note: NoteSummary) => noteTags(note).map((tag) => tag.name),
    [noteTags],
  )
  const books = useMemo(
    () => new Map(props.books?.map((book) => [book.id, book.name])),
    [props.books],
  )
  const available = useMemo(
    () =>
      tableColumns(
        notes,
        properties,
        { ...NO_SETTINGS, added: settings.added, extraFields: settings.extraFields },
        collator,
      ),
    [notes, properties, settings.added, settings.extraFields, collator],
  )
  const allColumns = useMemo(
    () => withFilteredProperties(available, settings.filters),
    [available, settings.filters],
  )
  const columns = useMemo(
    () => arrangeTableColumns(allColumns, { hidden: settings.hidden, order: settings.order }),
    [allColumns, settings.hidden, settings.order],
  )
  const readsProperty = useMemo(
    () => Object.keys(settings.filters).some((id) => id.startsWith('property:')),
    [settings.filters],
  )
  const rows = useMemo(() => {
    const candidates = readsProperty && loaded < notes.length ? notes.filter(ready) : notes
    return tableRows(candidates, columns, properties, settings, tagNames, collator, books)
  }, [
    notes,
    columns,
    properties,
    settings,
    tagNames,
    collator,
    books,
    ready,
    loaded,
    readsProperty,
  ])
  const order = useMemo(() => rows.map((note) => note.id), [rows])
  const chosen = useMemo(() => (selection ? new Set(selection.ids) : undefined), [selection])
  const complete = !readsProperty || loaded === notes.length
  useLayoutEffect(() => {
    onRows?.(order, complete)
  }, [order, complete, onRows])
  const now = useNow()
  const dates = useEditorSetting('listDates')
  const { width, edge } = usePaneResize(BOARD_PANE, props.fittedWidth)

  const scroller = useRef<HTMLDivElement>(null)
  const [view, setView] = useState(() => tableView(width, 0, 0, 0))
  const measure = useStable(() => {
    const el = scroller.current
    if (!el) return
    const next = tableView(el.clientWidth || width, el.clientHeight, el.scrollLeft, el.scrollTop)
    setView((was) => (sameTableView(was, next) ? was : next))
  })
  const observeScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scroller.current = el
      if (!el) return
      const resized = new ResizeObserver(() => measure())
      resized.observe(el)
      measure()
      return () => {
        resized.disconnect()
        scroller.current = null
      }
    },
    [measure],
  )

  const [active, setActive] = useState<Cell>({ row: 0, column: 0 })
  const shownActive = {
    row: Math.min(active.row, rows.length - 1),
    column: Math.min(active.column, columns.length - 1),
  }
  const [editing, setEditingState] = useState<Editing | null>(null)
  const editingKey = editing?.key
  const editingId = editing?.id
  const editingColumn = useMemo(
    () => (editingKey ? columns.findIndex((c) => c.id === propertyColumnId(editingKey)) : -1),
    [columns, editingKey],
  )
  const editingRow = useMemo(
    () => (editingId ? rows.findIndex((n) => n.id === editingId) : -1),
    [rows, editingId],
  )
  const first = clamp(rows.length - (view.lastRow - view.firstRow), 0, view.firstRow)
  const last = Math.min(rows.length, view.lastRow)
  const shown = useMemo(() => {
    const indexes: number[] = []
    for (let i = first; i < last; i++) indexes.push(i)
    for (const row of [shownActive.row, editingRow]) {
      if (row >= 0 && (row < first || row >= last) && !indexes.includes(row)) indexes.push(row)
    }
    return indexes.sort((a, b) => a - b)
  }, [first, last, shownActive.row, editingRow])
  const rendered = useMemo(() => shown.map((i) => rows[i]!), [shown, rows])
  const headlines = useHeadlines(props.headlines, rendered)

  const pendingFocus = useRef<Cell | null>(null)
  const reveal = (row: number, column?: number) => {
    const el = scroller.current
    if (!el) return
    if (row >= 0) {
      const top = row * ROW_HEIGHT
      if (top < el.scrollTop) el.scrollTop = top
      else if (top + ROW_HEIGHT * 2 > el.scrollTop + el.clientHeight) {
        el.scrollTop = top + ROW_HEIGHT * 2 - el.clientHeight
      }
    }
    if (column !== undefined) {
      const offset = columnOffset(view, Math.abs(el.scrollLeft), column)
      el.scrollLeft = getComputedStyle(el).direction === 'rtl' ? -offset : offset
    }
    measure()
  }
  const focusCell = (cell: Cell) => {
    pendingFocus.current = cell
    setActive(cell)
    reveal(cell.row, cell.column)
  }
  // Resolve focus against the committed window, never detached cells from a previous scroll.
  useLayoutEffect(() => {
    const cell = pendingFocus.current
    if (!cell) return
    pendingFocus.current = null
    const selector = `[aria-rowindex="${cell.row + 2}"] [aria-colindex="${cell.column + 1}"]`
    const el = scroller.current?.querySelector<HTMLElement>(selector)
    const target = cell.row === -1 ? el?.querySelector('button') : el
    target?.focus({ preventScroll: true })
  })

  // A note opened from elsewhere scrolls into view.
  const shownOpen = useRef(selected)
  useEffect(() => {
    if (shownOpen.current === selected) return
    shownOpen.current = selected
    const at = rows.findIndex((n) => n.id === selected)
    if (at >= 0) reveal(at)
  })

  // What the open editor holds, read by its blur, which can come after Return or Escape closed it.
  const editingNow = useRef<Editing | null>(null)
  const setEditing = (next: Editing | null) => {
    editingNow.current = next
    setEditingState(next)
  }
  const [notice, setNotice] = useState<MessageKey | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [notice])

  const write = useStable(async (note: NoteSummary, key: string, value: PropertyValue) => {
    if (!onWrite) return
    const before = tableValue(properties, note.id, key)
    if (JSON.stringify(before ?? null) === JSON.stringify(value) && before !== undefined) return
    const finish = patch(note, key, value)
    try {
      await onWrite(note.id, key, value)
      finish(true)
    } catch (e) {
      finish(false)
      console.warn('W_TABLE_WRITE_FAILED', errorCode(e), note.id)
      setNotice(writeMessage(e))
    }
  })

  const startEditing = (note: NoteSummary, column: TableColumn) => {
    if (!onWrite || !ready(note) || !('key' in column)) return
    if (column.type === 'checkbox') {
      void write(note, column.key, tableValue(properties, note.id, column.key) !== true)
      return
    }
    const initialText = editText(tableValue(properties, note.id, column.key))
    setEditing({
      initialText,
      id: note.id,
      key: column.key,
      type: column.type,
      text: initialText,
    })
  }
  /** Closes the cell's editor once, writing what it holds when `keep`; `then` takes the keyboard, none on a blur. */
  const finishEditing = (keep: boolean, then: Cell | null) => {
    const was = editingNow.current
    if (!was) return
    setEditing(null)
    // Opening a mixed column must not turn a number into text or add an absent property.
    if (keep && was.text !== was.initialText) {
      const note = notes.find((n) => n.id === was.id)
      if (note) void write(note, was.key, parseCell(was.type, was.text))
    }
    if (then) focusCell(then)
  }

  const showMenu = useContextMenu('tableColumn', COLUMN_MENU, (action, target) => {
    if (target.view !== props.view) return
    const id = target.column.id
    const was = target.settings
    if (action === 'sortAscending')
      changeSettings({ ...was, sort: { column: id, descending: false } })
    else if (action === 'sortDescending')
      changeSettings({ ...was, sort: { column: id, descending: true } })
    else if (action === 'clearSort') changeSettings({ ...was, sort: undefined })
    else if (action === 'clearFilter') changeSettings(withFilter(was, id, undefined))
    else if (action === 'first') changeSettings(moveTableColumn(allColumns, was, id, 'first'))
    else if (action === 'hide') {
      const hidden = [...was.hidden, id]
      changeSettings(applyColumnLayout(was, { ...was, hidden }))
    } else if (action === 'showAll') changeSettings({ ...was, hidden: [] })
    else changeSettings(withFilter(was, id, filteredAs(target, action) ? undefined : action))
  })
  const openColumnMenu = (column: TableColumn, anchor: HTMLElement) => {
    const box = anchor.getBoundingClientRect()
    const canMove = column.id !== 'field:title' && columns[1]?.id !== column.id
    void showMenu({ view: props.view, column, settings, canMove }, { x: box.left, y: box.bottom })
  }

  const [adding, setAdding] = useState<{ text: string; invalid: boolean } | null>(null)
  const addProperty = () => {
    if (!adding) return
    const key = adding.text.trim()
    if (!validPropertyKey(key)) return setAdding({ ...adding, invalid: true })
    setAdding(null)
    const id = propertyColumnId(key)
    if (!columns.some((c) => c.id === id)) {
      changeSettings({
        ...settings,
        added: [...settings.added.filter((k) => k !== key), key],
        hidden: settings.hidden.filter((h) => h !== id),
      })
    }
  }

  const moveKey = (event: KeyboardEvent, cell: Cell): boolean => {
    if (event.altKey) return false
    if (event.ctrlKey || event.metaKey) {
      if (event.key !== 'Home' && event.key !== 'End') return false
      event.preventDefault()
      if (event.key === 'Home') {
        if (scroller.current) scroller.current.scrollTop = 0
        focusCell({ row: -1, column: 0 })
      } else focusCell({ row: rows.length - 1, column: columns.length - 1 })
      return true
    }
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / ROW_HEIGHT) - 1)
    const rtl = scroller.current ? getComputedStyle(scroller.current).direction === 'rtl' : false
    const across = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    let next: Cell | undefined
    if (across) next = { row: cell.row, column: cell.column + (rtl ? -across : across) }
    else if (event.key === 'ArrowDown') next = { row: cell.row + 1, column: cell.column }
    else if (event.key === 'ArrowUp') next = { row: cell.row - 1, column: cell.column }
    else if (event.key === 'Home') next = { row: cell.row, column: 0 }
    else if (event.key === 'End') next = { row: cell.row, column: columns.length - 1 }
    else if (event.key === 'PageDown')
      next = { row: Math.min(rows.length - 1, cell.row + page), column: cell.column }
    else if (event.key === 'PageUp')
      next = { row: Math.max(0, cell.row - page), column: cell.column }
    if (!next) return false
    event.preventDefault()
    const row = clamp(next.row, -1, rows.length - 1)
    const column = clamp(next.column, 0, columns.length - 1)
    focusCell({ row, column })
    return true
  }

  const selectionKey = (event: KeyboardEvent<HTMLElement>, cell: Cell) => {
    if (!onSelection) return false
    if (heldCommandKey(event)) {
      event.preventDefault()
      return true
    }
    const focused = order[cell.row]
    if (commandMatches('list.selectAll', event)) {
      event.preventDefault()
      const next = selectAll(selection, selected ?? focused, order)
      if (next) onSelection(next)
      return true
    }
    if (selection && commandMatches('list.clearSelection', event)) {
      event.preventDefault()
      onSelection(undefined)
      const open = selected === undefined ? -1 : order.indexOf(selected)
      if (open >= 0) focusCell({ ...cell, row: open })
      return true
    }
    const by = commandMatches('list.extendDown', event, true)
      ? 1
      : commandMatches('list.extendUp', event, true)
        ? -1
        : 0
    if (!by || !focused) return false
    event.preventDefault()
    const next = selectStep(selection, focused, by, order)
    if (next) {
      focusCell({ ...cell, row: order.indexOf(next.lead) })
      onSelection(next)
    }
    return true
  }
  const cellKeyDown = (event: KeyboardEvent<HTMLElement>, cell: Cell) => {
    if (event.target !== event.currentTarget) {
      if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox') {
        if (!selectionKey(event, cell)) moveKey(event, cell)
      }
      return
    }
    if (selectionKey(event, cell) || moveKey(event, cell)) return
    const note = rows[cell.row]
    const column = columns[cell.column]
    if (!column) return
    if (props.onFind && commandMatches('search.fromList', event)) {
      event.preventDefault()
      return props.onFind()
    }
    if (!note) return
    if (props.onMenu && commandMatches('list.rowMenu', event)) {
      event.preventDefault()
      const box = event.currentTarget.getBoundingClientRect()
      return props.onMenu(note.id, { x: box.left, y: box.bottom })
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const editable = onWrite && ready(note) && 'key' in column
    if (event.key === 'Enter') {
      event.preventDefault()
      if ('field' in column) return onSelect(note.id)
      return startEditing(note, column)
    }
    if (event.key === 'F2' || (event.key === ' ' && editable && column.type === 'checkbox')) {
      event.preventDefault()
      return startEditing(note, column)
    }
    if (editable && (event.key === 'Backspace' || event.key === 'Delete')) {
      event.preventDefault()
      void write(note, column.key, null)
    }
  }

  const emptyText =
    props.empty && notes.length === 0
      ? listEmpty(props.empty, props.editing, !!props.onSearchAll)
      : undefined
  const filtered = Object.keys(settings.filters).length > 0
  const tabStop = rows.length === 0 ? { row: -1, column: 0 } : shownActive
  const slots = tableSlots(view, columns.length, shownActive.column, editingColumn)
  const gridStyle = {
    '--table-columns': [...slots.map((slot) => slot.width), view.columnWidth]
      .map((size) => `${size}px`)
      .join(' '),
  } as CSSProperties
  const cells = (render: (column: TableColumn, index: number) => ReactNode) =>
    slots.map(({ index }, slot) =>
      index === undefined ? (
        <div key={'gap:' + slot} role="presentation" aria-hidden="true" />
      ) : (
        render(columns[index]!, index)
      ),
    )

  const headCell = (column: TableColumn, index: number) => {
    const sorted = settings.sort?.column === column.id ? settings.sort : undefined
    const name = columnName(column)
    return (
      <div
        key={column.id}
        role="columnheader"
        className={`table-head-cell${index === 0 ? ' table-sticky' : ''}`}
        aria-colindex={index + 1}
        aria-sort={sorted ? (sorted.descending ? 'descending' : 'ascending') : undefined}
      >
        <button
          type="button"
          className="table-head-button"
          tabIndex={tabStop.row === -1 && tabStop.column === index ? 0 : -1}
          aria-label={
            'type' in column
              ? format(t('table.columnHeader'), { column: name, type: typeLabel(column.type) })
              : name
          }
          title={'type' in column ? typeLabel(column.type) : undefined}
          aria-haspopup="menu"
          onFocus={() => setActive({ row: -1, column: index })}
          onClick={(e) => openColumnMenu(column, e.currentTarget)}
          onKeyDown={(e) => {
            if (moveKey(e, { row: -1, column: index })) return
          }}
        >
          <span className="table-head-name" dir="auto">
            {name}
          </span>
          {sorted ? (
            <span
              className="table-head-mark"
              role="img"
              aria-label={t(sorted.descending ? 'table.sortedDescending' : 'table.sortedAscending')}
            >
              <Icon
                name={sorted.descending ? 'table.sortDescending' : 'table.sortAscending'}
                size="sm"
              />
            </span>
          ) : null}
          {settings.filters[column.id] ? (
            <span className="table-head-mark" role="img" aria-label={t('table.filtered')}>
              <Icon name="filter" size="sm" />
            </span>
          ) : null}
        </button>
      </div>
    )
  }

  const cellContent = (note: NoteSummary, column: TableColumn): ReactNode => {
    if ('field' in column) {
      if (column.field === 'title') {
        const title = displayTitle(note.title, headlines.get(note.id))
        return (
          <span className={note.title ? 'table-title' : 'table-title is-untitled'} dir="auto">
            {title}
          </span>
        )
      }
      if (column.field === 'status') {
        return note.status === 'none' ? null : (
          <span className={`table-status status-${note.status}`}>
            <Icon name={STATUS_ICONS[note.status]} size="sm" />
            <span className="table-text">{t(`status.${note.status}`)}</span>
          </span>
        )
      }
      if (column.field === 'pinned')
        return note.pinned ? (
          <span className="table-status">
            <Icon name="note.pinned" size="sm" />
            <span className="table-text">{t('table.pinned')}</span>
          </span>
        ) : null
      if (column.field === 'book') {
        const name = note.bookId && books.get(note.bookId)
        return name ? (
          <span className="table-text" dir="auto" title={name}>
            {name}
          </span>
        ) : null
      }
      if (column.field === 'created' || column.field === 'updated') {
        const time = column.field === 'created' ? note.createdAt : note.updatedAt
        return (
          <time dateTime={new Date(time).toISOString()} title={fullDate(time, locale)}>
            {rowDate(time, now, locale, dates)}
          </time>
        )
      }
      const chips = noteTags(note)
      if (chips.length === 0) return null
      return (
        <span className="table-chips">
          {chips.map((tag) => (
            <span
              key={tag.id}
              className={`table-chip${tag.color ? ` ${tagColorClass(tag.color)}` : ''}`}
              style={tagColorStyle(tag.color)}
              dir="auto"
            >
              {tag.color ? <TagDot color={tag.color} name={tag.name} /> : null}
              {tag.name}
            </span>
          ))}
        </span>
      )
    }
    const value = tableValue(properties, note.id, column.key)
    if (value === undefined || value === null) return null
    if (column.type === 'checkbox' || typeof value === 'boolean') {
      return (
        <input
          type="checkbox"
          className="table-check"
          tabIndex={-1}
          aria-label={column.key}
          checked={value === true}
          disabled={!onWrite || !ready(note)}
          onChange={() => void write(note, column.key, value !== true)}
        />
      )
    }
    if (Array.isArray(value)) {
      return (
        <span className="table-chips">
          {value.map((item, i) => (
            <span key={i} className="table-chip" dir="auto">
              {item}
            </span>
          ))}
        </span>
      )
    }
    const text =
      column.type === 'date' && typeof value === 'string'
        ? dayText(value, dateFormatter)
        : String(value)
    return (
      <span className="table-text" dir="auto">
        {text}
      </span>
    )
  }

  const bodyCell = (note: NoteSummary, rowIndex: number, column: TableColumn, index: number) => {
    const isEditing =
      editing !== null && 'key' in column && editing.id === note.id && editing.key === column.key
    const tabbable = tabStop.row === rowIndex && tabStop.column === index
    const numeric = 'type' in column && column.type === 'number'
    return (
      <div
        key={column.id}
        role={index === 0 ? 'rowheader' : 'gridcell'}
        className={`table-cell${index === 0 ? ' table-sticky' : ''}${numeric ? ' is-number' : ''}`}
        aria-colindex={index + 1}
        aria-readonly={'key' in column && onWrite && ready(note) ? undefined : true}
        tabIndex={tabbable && !isEditing ? 0 : -1}
        onFocus={(e) => {
          if (e.target === e.currentTarget) setActive({ row: rowIndex, column: index })
        }}
        onMouseDown={(e) => {
          if (onSelection && e.shiftKey && !(e.target instanceof HTMLInputElement))
            e.preventDefault()
          setActive({ row: rowIndex, column: index })
        }}
        onClick={(e) => {
          if (e.target instanceof HTMLInputElement) return
          if (onSelection && (e.shiftKey || e.metaKey)) {
            e.currentTarget.focus()
            const gesture = e.metaKey ? selectToggle : selectRange
            return onSelection(gesture(selection, selected, note.id, order))
          }
          if (index === 0) onSelect(note.id)
          else e.currentTarget.focus()
        }}
        onDoubleClick={(e) => {
          if (e.shiftKey || e.metaKey) return
          if ('key' in column && column.type !== 'checkbox') startEditing(note, column)
        }}
        onKeyDown={(e) => cellKeyDown(e, { row: rowIndex, column: index })}
      >
        {isEditing ? (
          <input
            className="table-input"
            type={editing.type === 'date' ? 'date' : 'text'}
            inputMode={editing.type === 'number' ? 'decimal' : undefined}
            aria-label={format(t('table.editCell'), { column: columnName(column) })}
            value={editing.text}
            autoFocus
            dir="auto"
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onBlur={() => finishEditing(true, null)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                finishEditing(false, { row: rowIndex, column: index })
              } else if (e.key === 'Enter') {
                e.preventDefault()
                finishEditing(true, { row: rowIndex, column: index })
              } else if (e.key === 'Tab') {
                const to = nextTableCell(
                  { row: rowIndex, column: index },
                  rows.length,
                  columns.length,
                  e.shiftKey,
                )
                if (!to) return
                e.preventDefault()
                finishEditing(true, to)
              }
            }}
          />
        ) : (
          cellContent(note, column)
        )}
      </div>
    )
  }

  return (
    <section
      className="list table-layout"
      data-devot-part="list"
      aria-label={t('noteList.label')}
      style={{ '--list-width': `${width}px` } as CSSProperties}
    >
      <ListHeader
        title={props.title}
        scope={props.scope}
        count={rows.length}
        capped={props.capped}
        icon={props.icon}
        onTitleMenu={props.onTitleMenu}
        leading={props.leading}
        onCreate={props.onCreate}
        filter={props.filter}
        sort={props.sort}
        sortButtonRef={props.sortButtonRef}
        layout={
          <div className="table-tools">
            <TableOptions
              key={props.view}
              columns={allColumns}
              settings={settings}
              onChange={changeSettings}
            />
            {props.layout}
          </div>
        }
        onFilterDone={() => focusCell(tabStop)}
      />
      <TableConditions columns={columns} settings={settings} onChange={changeSettings} />
      {failed ? (
        <div className="table-load-error" role="alert">
          {t('table.loadFailed')}
          <button className="button" type="button" onClick={retry}>
            {t('table.retry')}
          </button>
        </div>
      ) : loading && notes.length > PROPERTY_BATCH ? (
        <progress
          className="table-progress"
          aria-label={t('table.loading')}
          max={notes.length}
          value={loaded}
        />
      ) : null}
      {emptyText ? (
        <ListEmptyContent text={emptyText} onSearchAll={props.onSearchAll} />
      ) : (
        <div
          ref={observeScroller}
          className="table-scroll"
          style={{ scrollPaddingInlineStart: view.titleWidth }}
          onScroll={measure}
        >
          <div
            role="grid"
            aria-multiselectable={onSelection ? true : undefined}
            aria-busy={loading || undefined}
            className="table-grid"
            aria-label={t('noteList.label')}
            aria-rowcount={rows.length + 1}
            aria-colcount={columns.length}
            style={gridStyle}
          >
            <div role="row" className="table-row table-head" aria-rowindex={1}>
              {cells(headCell)}
              <div role="presentation" className="table-head-cell table-add">
                {adding ? (
                  <input
                    className="table-input"
                    aria-label={t('table.propertyName')}
                    placeholder={t('table.propertyName')}
                    aria-invalid={adding.invalid || undefined}
                    title={adding.invalid ? t('table.propertyInvalid') : undefined}
                    value={adding.text}
                    autoFocus
                    dir="auto"
                    onChange={(e) => setAdding({ text: e.target.value, invalid: false })}
                    onBlur={() => setAdding(null)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addProperty()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        setAdding(null)
                      }
                    }}
                  />
                ) : onWrite ? (
                  <button
                    type="button"
                    className="tool table-add-button"
                    aria-label={t('table.addProperty')}
                    title={t('table.addProperty')}
                    onClick={() => setAdding({ text: '', invalid: false })}
                  >
                    <Icon name="table.addProperty" size="sm" />
                  </button>
                ) : null}
              </div>
            </div>
            {adding?.invalid ? (
              <div className="table-notice" role="alert">
                {t('table.propertyInvalid')}
              </div>
            ) : null}
            {rows.length === 0 && filtered && !loading && !failed ? (
              <div className="table-none">
                <ListEmptyContent
                  text={{ message: 'table.noMatches', action: 'table.clearFilters' }}
                  onSearchAll={() => changeSettings({ ...settings, filters: {} })}
                />
              </div>
            ) : (
              <div className="table-body" style={{ height: rows.length * ROW_HEIGHT }}>
                {shown.map((rowIndex) => {
                  const note = rows[rowIndex]!
                  const isSelected = chosen
                    ? chosen.has(note.id)
                    : note.id === (props.opening ?? selected)
                  return (
                    <div
                      key={note.id}
                      role="row"
                      className="table-row"
                      aria-rowindex={rowIndex + 2}
                      aria-selected={isSelected}
                      data-note-id={note.id}
                      style={{ top: rowIndex * ROW_HEIGHT }}
                      onContextMenu={
                        props.onMenu
                          ? (e) => {
                              e.preventDefault()
                              props.onMenu?.(note.id)
                            }
                          : undefined
                      }
                    >
                      {cells((column, index) => bodyCell(note, rowIndex, column, index))}
                      <div
                        role="presentation"
                        className="table-cell table-cell-spacer"
                        aria-hidden="true"
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
      {notice ? (
        <div className="table-notice" role="alert">
          {t(notice)}
        </div>
      ) : null}
      <div className="list-resize" aria-label={t('table.resize')} {...edge} />
    </section>
  )
})
