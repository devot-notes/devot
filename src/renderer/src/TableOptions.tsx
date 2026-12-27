import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PropertyType } from '../../core/propertyTypes'
import { format, t, type MessageKey } from './i18n'
import { formatNumber } from './format'
import { useLocale } from './liveLocale'
import { Icon } from './icons/Icon'
import { useRowMotion } from './rowMotion'
import { useModalDialog } from './modalDialog'
import {
  applyColumnLayout,
  arrangeTableColumns,
  moveTableColumn,
  withFilter,
  type TableColumn,
  type TableFilter,
  type TableSettings,
} from './table'
import './tableOptions.css'

const FIELD_LABELS: Readonly<Record<string, MessageKey>> = {
  'field:title': 'table.title',
  'field:status': 'table.status',
  'field:tags': 'table.tags',
  'field:updated': 'table.updated',
  'field:book': 'table.book',
  'field:created': 'table.created',
  'field:pinned': 'table.pinned',
}

export const columnName = (column: TableColumn) =>
  'field' in column ? t(FIELD_LABELS[column.id]!) : column.key

export const typeLabel = (type: PropertyType) => t(`table.type.${type}`)

type OptionsProps = {
  columns: readonly TableColumn[]
  settings: TableSettings
  onChange: (settings: TableSettings) => void
}

export function TableOptions(props: OptionsProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="sort-chip table-options"
        title={t('table.manageColumns')}
        aria-label={t('table.manageColumns')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Icon name="settings.defaults" size="sm" />
        <span className="sort-chip-label">{t('table.columns')}</span>
      </button>
      {open ? <ColumnDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

const PAGE_SIZE = 40

function ColumnDialog({
  columns,
  settings,
  onChange,
  onClose,
}: OptionsProps & { onClose: () => void }) {
  const dialog = useModalDialog({ onCancel: onClose, followClose: true })
  const [draft, setDraft] = useState(settings)
  const [query, setQuery] = useState('')
  const locale = useLocale()
  const [page, setPage] = useState(0)
  const needle = query.trim().toLocaleLowerCase(locale)
  const hidden = useMemo(() => new Set(draft.hidden), [draft.hidden])
  const ordered = useMemo(
    () => arrangeTableColumns(columns, { order: draft.order, hidden: [] }),
    [columns, draft.order],
  )
  const matches = useMemo(
    () =>
      needle
        ? ordered.filter((col) => columnName(col).toLocaleLowerCase(locale).includes(needle))
        : ordered,
    [needle, ordered, locale],
  )
  const lastPage = Math.ceil(matches.length / PAGE_SIZE) - 1
  const current = matches.length ? Math.min(page, lastPage) : 0
  const offset = current * PAGE_SIZE
  const shown = matches.slice(offset, offset + PAGE_SIZE)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const pageKey = current + '|' + needle
  const moved = useRef<{ id: string; direction: 'up' | 'down' } | null>(null)
  useRowMotion(
    () => list.current,
    'data-table-column',
    shown.map((column) => column.id),
    pageKey,
    'slide',
  )
  useLayoutEffect(() => {
    const target = moved.current
    if (!target) return
    moved.current = null
    // Crossing a page boundary recreates the button in the new page.
    const row = [...(list.current?.children ?? [])].find(
      (item) => item.getAttribute('data-table-column') === target.id,
    )
    const button = row?.querySelector<HTMLButtonElement>('[data-move="' + target.direction + '"]')
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
  })
  function move(index: number, id: string, direction: 'up' | 'down' | 'first') {
    const next = moveTableColumn(columns, draft, id, direction)
    if (direction === 'first') {
      moved.current = { id, direction: 'up' }
      setQuery('')
      setPage(0)
      setDraft({ ...next, hidden: draft.hidden.filter((column) => column !== id) })
      return
    }
    if (next === draft) return
    moved.current = { id, direction }
    setPage(Math.floor((index + (direction === 'up' ? -1 : 1)) / PAGE_SIZE))
    setDraft(next)
  }
  function showMatches() {
    const excluded = new Set(draft.hidden)
    for (const column of ordered) excluded.add(column.id)
    for (const column of matches) excluded.delete(column.id)
    excluded.delete('field:title')
    search.current?.focus()
    setDraft({ ...draft, hidden: [...excluded] })
    setPage(0)
    setQuery('')
  }
  function toggle(id: string) {
    setDraft({
      ...draft,
      hidden: hidden.has(id) ? draft.hidden.filter((h) => h !== id) : [...draft.hidden, id],
    })
  }
  function save() {
    onChange(applyColumnLayout(settings, draft))
    onClose()
  }
  return (
    <dialog
      {...dialog}
      className="sheet table-column-dialog"
      aria-labelledby="table-options-title"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id="table-options-title" className="sheet-title">
        {t('table.manageColumns')}
      </h2>
      <p className="sheet-detail">{t('table.columnHint')}</p>
      <input
        ref={search}
        className="pick-filter"
        autoFocus
        dir="auto"
        type="text"
        aria-label={t('table.findColumn')}
        placeholder={t('table.findColumn')}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setPage(0)
        }}
      />
      {lastPage > 0 ? (
        <div className="table-column-pages">
          <button
            type="button"
            className="tool tool-small"
            aria-label={t('table.previousColumns')}
            aria-disabled={current === 0}
            onClick={() => {
              if (current > 0) setPage(current - 1)
            }}
          >
            <Icon name="nav.back" size="sm" />
          </button>
          <span role="status">
            {format(t('table.columnRange'), {
              first: formatNumber(offset + 1, locale),
              last: formatNumber(offset + shown.length, locale),
              total: formatNumber(matches.length, locale),
            })}
          </span>
          <button
            type="button"
            className="tool tool-small"
            aria-label={t('table.nextColumns')}
            aria-disabled={current === lastPage}
            onClick={() => {
              if (current < lastPage) setPage(current + 1)
            }}
          >
            <Icon name="nav.forward" size="sm" />
          </button>
        </div>
      ) : null}
      <ul key={pageKey} ref={list} className="pick-list">
        {shown.map((column, local) => {
          const index = local + offset
          const id = column.id
          const name = columnName(column)
          const fixed = id === 'field:title'
          const up = format(t('table.earlier'), { column: name })
          const down = format(t('table.later'), { column: name })
          return (
            <li
              className="pick-row"
              key={id}
              data-table-column={id}
              aria-posinset={index + 1}
              aria-setsize={matches.length}
            >
              <label>
                <input
                  type="checkbox"
                  aria-label={name}
                  checked={fixed || !hidden.has(id)}
                  disabled={fixed}
                  onChange={() => toggle(id)}
                />
                <span className="pick-name" dir="auto" title={name}>
                  {name}
                </span>
              </label>
              {'type' in column ? (
                <span className="table-column-type">{typeLabel(column.type)}</span>
              ) : null}
              {!fixed && needle ? (
                <button
                  type="button"
                  className="tool tool-small"
                  title={t('table.first')}
                  aria-label={format(t('table.firstNamed'), { column: name })}
                  onClick={() => move(index, id, 'first')}
                >
                  <Icon name="table.moveRowUp" size="sm" />
                </button>
              ) : !fixed ? (
                <>
                  <button
                    type="button"
                    className="tool tool-small"
                    title={up}
                    aria-label={up}
                    aria-disabled={index < 2}
                    data-move="up"
                    onClick={() => move(index, id, 'up')}
                  >
                    <Icon name="table.moveRowUp" size="sm" />
                  </button>
                  <button
                    type="button"
                    className="tool tool-small"
                    title={down}
                    aria-label={down}
                    aria-disabled={index === matches.length - 1}
                    data-move="down"
                    onClick={() => move(index, id, 'down')}
                  >
                    <Icon name="table.moveRowDown" size="sm" />
                  </button>
                </>
              ) : null}
            </li>
          )
        })}
        {shown.length === 0 ? (
          <li role="status" className="pick-row">
            {t('table.noColumns')}
          </li>
        ) : null}
      </ul>
      <div className="confirm-actions table-column-reset">
        {needle && matches.length ? (
          <button
            type="button"
            className="button"
            aria-label={t('table.showMatchingOnly')}
            onClick={showMatches}
          >
            {t('table.showMatchingOnly')}
          </button>
        ) : null}
        <button
          type="button"
          className="button"
          disabled={!draft.hidden.length}
          onClick={() => setDraft({ ...draft, hidden: [] })}
        >
          {t('table.showAllColumns')}
        </button>
        <button
          type="button"
          className="button"
          disabled={!draft.order?.length}
          onClick={() => setDraft({ ...draft, order: undefined })}
        >
          {t('table.resetOrder')}
        </button>
      </div>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="button button-default" onClick={save}>
          {t('dialog.save')}
        </button>
      </div>
    </dialog>
  )
}

const FILTER_LABELS: Record<TableFilter, MessageKey> = {
  filled: 'table.filterFilled',
  empty: 'table.filterEmpty',
  checked: 'table.filterChecked',
  unchecked: 'table.filterUnchecked',
  active: 'status.active',
  on_hold: 'status.on_hold',
  completed: 'status.completed',
  dropped: 'status.dropped',
}

export function filterLabel(column: TableColumn, filter: TableFilter): MessageKey {
  if (column.id === 'field:pinned') {
    if (filter === 'checked') return 'search.rule.pinned'
    if (filter === 'unchecked') return 'search.rule.notPinned'
  }
  if (column.id === 'field:status' && filter === 'empty') return 'status.none'
  return FILTER_LABELS[filter]
}

/** A filter or sort can otherwise disappear beyond the scroll edge. */
export const TableConditions = memo(function TableConditions({
  columns,
  settings,
  onChange,
}: OptionsProps) {
  useLocale()
  const { sort, filters } = settings
  if (!sort && Object.keys(filters).length === 0) return null
  const chip = (column: TableColumn, condition: MessageKey, kind: 'sort' | 'filter') => {
    const name = columnName(column)
    const text = format(t('table.condition'), { column: name, condition: t(condition) })
    const sorted = kind === 'sort'
    const label = format(t(sorted ? 'table.clearColumnSort' : 'table.clearColumnFilter'), {
      column: name,
    })
    return (
      <button
        key={kind + column.id}
        className="sort-chip"
        type="button"
        aria-label={label}
        title={text}
        onClick={() =>
          onChange(
            sorted ? { ...settings, sort: undefined } : withFilter(settings, column.id, undefined),
          )
        }
      >
        <span className="sort-chip-label" dir="auto">
          {text}
        </span>
        <Icon name="tag.remove" size="xs" />
      </button>
    )
  }
  const conditions = []
  for (const column of columns) {
    if (sort?.column === column.id)
      conditions.push(
        chip(column, sort.descending ? 'table.sortedDescending' : 'table.sortedAscending', 'sort'),
      )
    const filter = filters[column.id]
    if (filter) conditions.push(chip(column, filterLabel(column, filter), 'filter'))
  }
  return conditions.length ? (
    <div className="table-conditions" role="group" aria-label={t('table.conditions')}>
      {conditions}
    </div>
  ) : null
})
