import { useLayoutEffect, useRef, useState } from 'react'
import type { PropertyType } from '../../core/propertyTypes'
import { format, t, type MessageKey } from './i18n'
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

function ColumnDialog({
  columns,
  settings,
  onChange,
  onClose,
}: OptionsProps & { onClose: () => void }) {
  const dialog = useModalDialog({ onCancel: onClose, followClose: true })
  const [draft, setDraft] = useState(settings)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const hidden = new Set(draft.hidden)
  const ordered = arrangeTableColumns(columns, { order: draft.order, hidden: [] })
  const shown = needle
    ? ordered.filter((col) => columnName(col).toLocaleLowerCase().includes(needle))
    : ordered
  const list = useRef<HTMLUListElement>(null)
  const moved = useRef<HTMLButtonElement | null>(null)
  useRowMotion(
    () => list.current,
    'data-table-column',
    shown.map((column) => column.id),
    needle,
    'slide',
  )
  useLayoutEffect(() => {
    const button = moved.current
    if (!button) return
    moved.current = null
    button.focus({ preventScroll: true })
    button.scrollIntoView({ block: 'nearest' })
  })
  function move(button: HTMLButtonElement, id: string, direction: 'up' | 'down') {
    const next = moveTableColumn(columns, draft, id, direction)
    if (next === draft) return
    moved.current = button
    setDraft(next)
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
        className="pick-filter"
        autoFocus
        dir="auto"
        type="text"
        aria-label={t('table.findColumn')}
        placeholder={t('table.findColumn')}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul ref={list} className="pick-list">
        {shown.map((column, index) => {
          const id = column.id
          const name = columnName(column)
          const fixed = id === 'field:title'
          const up = format(t('table.earlier'), { column: name })
          const down = format(t('table.later'), { column: name })
          return (
            <li className="pick-row" key={id} data-table-column={id}>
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
              {!fixed && !needle ? (
                <>
                  <button
                    type="button"
                    className="tool tool-small"
                    title={up}
                    aria-label={up}
                    aria-disabled={index < 2}
                    onClick={(event) => move(event.currentTarget, id, 'up')}
                  >
                    <Icon name="table.moveRowUp" size="sm" />
                  </button>
                  <button
                    type="button"
                    className="tool tool-small"
                    title={down}
                    aria-label={down}
                    aria-disabled={index === shown.length - 1}
                    onClick={(event) => move(event.currentTarget, id, 'down')}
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
}

/** A filter or sort can otherwise disappear beyond the scroll edge. */
export function TableConditions({ columns, settings, onChange }: OptionsProps) {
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
    if (filter) conditions.push(chip(column, FILTER_LABELS[filter], 'filter'))
  }
  return conditions.length ? (
    <div className="table-conditions" role="group" aria-label={t('table.conditions')}>
      {conditions}
    </div>
  ) : null
}
