// The table layout's columns, order, filters and cells: the note fields, then each front matter
// property the view's notes hold, typed by their values (core/propertyTypes.ts).
import { isRecord } from '../../core/isRecord'
import { NOTE_STATUSES } from '../../core/storage'
import type { NoteSummary } from '../../core'
import {
  extendPropertyType,
  validPropertyKey,
  type Properties,
  type PropertyType,
  type PropertyValue,
} from '../../core/propertyTypes'

const FIELDS = ['title', 'status', 'tags', 'updated'] as const
const EXTRA_FIELDS = ['book', 'created', 'pinned'] as const
type ExtraField = (typeof EXTRA_FIELDS)[number]
export type FieldColumn = (typeof FIELDS)[number] | ExtraField

export type TableColumn =
  | { id: `field:${FieldColumn}`; field: FieldColumn }
  | { id: `property:${string}`; key: string; type: PropertyType }

export const STATUS_FILTERS = NOTE_STATUSES.filter((status) => status !== 'none')
export type TableFilter =
  | 'filled'
  | 'empty'
  | 'checked'
  | 'unchecked'
  | (typeof STATUS_FILTERS)[number]

export interface TableSettings {
  sort?: { column: string; descending: boolean } | undefined
  filters: Readonly<Record<string, TableFilter>>
  hidden: readonly string[]
  /** Optional fields this view already knows, including any the user chose to show. */
  extraFields?: readonly ExtraField[] | undefined
  /** Manual order, excluding the fixed title. A missing order follows prevalence. */
  order?: readonly string[] | undefined
  /** Properties added from the table that no note holds yet. */
  added: readonly string[]
}

export const NO_SETTINGS: TableSettings = { filters: {}, hidden: [], added: [] }

// Offer new metadata without changing column positions in existing views.
export function withTableFields(settings: TableSettings): TableSettings {
  const newFields = EXTRA_FIELDS.filter((field) => !settings.extraFields?.includes(field))
  if (!newFields.length) return settings
  return {
    ...settings,
    extraFields: EXTRA_FIELDS,
    hidden: [...new Set([...settings.hidden, ...newFields.map((field) => 'field:' + field)])],
  }
}

export const propertyColumnId = (key: string): `property:${string}` => `property:${key}`

/** The fields, then the properties the most notes hold first (ties by name), then those added from the table; hidden ones left out. */
export function tableColumns(
  notes: readonly NoteSummary[],
  properties: ReadonlyMap<string, Properties>,
  settings: TableSettings,
  collator: Pick<Intl.Collator, 'compare'>,
): TableColumn[] {
  // Temporary space is proportional to the number of keys, even when every row is dense.
  const fields = new Map<string, { count: number; type: PropertyType | undefined }>()
  for (const note of notes) {
    const own = properties.get(note.id)
    if (!own) continue
    for (const key in own) {
      if (!Object.hasOwn(own, key)) continue
      let entry = fields.get(key)
      if (!entry) {
        entry = { count: 0, type: undefined }
        fields.set(key, entry)
      }
      entry.count++
      if (entry.type !== 'list') entry.type = extendPropertyType(entry.type, own[key]!)
    }
  }
  for (const key of settings.added)
    if (!fields.has(key)) fields.set(key, { count: 0, type: undefined })
  const keys = [...fields.keys()].sort(
    (a, b) => fields.get(b)!.count - fields.get(a)!.count || collator.compare(a, b),
  )
  const columns: TableColumn[] = [...FIELDS, ...(settings.extraFields ?? [])].map((field) => ({
    id: `field:${field}`,
    field,
  }))
  for (const key of keys) {
    columns.push({ id: propertyColumnId(key), key, type: fields.get(key)!.type ?? 'text' })
  }
  return arrangeTableColumns(withFilteredProperties(columns, settings.filters), settings)
}

/** A filter must still apply when a narrower search contains no copies of its property. */
export function withFilteredProperties(
  columns: readonly TableColumn[],
  filters: TableSettings['filters'],
): readonly TableColumn[] {
  const ids = Object.keys(filters).filter((id) => id.startsWith('property:'))
  if (!ids.length) return columns
  const present = new Set<string>(columns.map((column) => column.id))
  const next = [...columns]
  for (const id of ids) {
    const key = id.slice('property:'.length)
    if (present.has(id) || !validPropertyKey(key)) continue
    const boolean = filters[id] === 'checked' || filters[id] === 'unchecked'
    next.push({ id: propertyColumnId(key), key, type: boolean ? 'checkbox' : 'text' })
  }
  return next
}

export function tableValue(
  properties: ReadonlyMap<string, Properties>,
  id: string,
  key: string,
): PropertyValue | undefined {
  const own = properties.get(id)
  return own && Object.hasOwn(own, key) ? own[key] : undefined
}

type ColumnLayout = Pick<TableSettings, 'hidden' | 'order'>

/** Changing visibility or position doesn't require scanning all the notes again. */
export function arrangeTableColumns(
  columns: readonly TableColumn[],
  layout: ColumnLayout,
): TableColumn[] {
  const { order, hidden } = layout
  const excluded = new Set(hidden)
  const visible = columns.filter((c) => c.id === 'field:title' || !excluded.has(c.id))
  if (!order?.length) return visible
  const remaining = new Map<string, TableColumn>(visible.map((column) => [column.id, column]))
  const arranged: TableColumn[] = []
  for (const id of ['field:title', ...order]) {
    const column = remaining.get(id)
    if (column) {
      arranged.push(column)
      remaining.delete(id)
    }
  }
  return arranged.concat([...remaining.values()])
}

export function moveTableColumn(
  columns: readonly TableColumn[],
  settings: TableSettings,
  id: string,
  move: 'up' | 'down' | 'first',
): TableSettings {
  const arranged = arrangeTableColumns(columns, { ...settings, hidden: [] })
  const at = arranged.findIndex((column) => column.id === id)
  const to = move === 'first' ? 1 : move === 'up' ? at - 1 : at + 1
  if (at < 1 || to < 1 || to >= arranged.length || at === to) return settings
  // A scoped search or a batch still loading may temporarily omit properties in this view.
  const order = [...new Set([...(settings.order ?? []), ...arranged.map((c) => c.id)])].filter(
    (entry) => entry !== 'field:title' && entry !== id,
  )
  const place = order.indexOf(arranged[to]!.id)
  order.splice(move === 'first' ? 0 : move === 'down' ? place + 1 : place, 0, id)
  return { ...settings, order }
}

export function applyColumnLayout(settings: TableSettings, layout: ColumnLayout): TableSettings {
  const hidden = new Set(layout.hidden)
  hidden.delete('field:title')
  const filters = Object.fromEntries(
    Object.entries(settings.filters).filter(([id]) => !hidden.has(id)),
  )
  const sort = settings.sort && !hidden.has(settings.sort.column) ? settings.sort : undefined
  return { ...settings, order: layout.order, hidden: [...hidden], filters, sort }
}

type Sortable = string | number | boolean | null

function cellOf(
  note: NoteSummary,
  column: TableColumn,
  properties: ReadonlyMap<string, Properties>,
  tagNames: (note: NoteSummary) => readonly string[],
  books: ReadonlyMap<string, string> | undefined,
): Sortable {
  if ('field' in column) {
    if (column.field === 'title') return note.title === '' ? null : note.title
    if (column.field === 'status')
      return note.status === 'none' ? null : NOTE_STATUSES.indexOf(note.status)
    if (column.field === 'updated') return note.updatedAt
    if (column.field === 'created') return note.createdAt
    if (column.field === 'pinned') return note.pinned
    if (column.field === 'book') return note.bookId ? (books?.get(note.bookId) ?? null) : null
    const tags = tagNames(note)
    return tags.length === 0 ? null : tags.join(', ')
  }
  const value = tableValue(properties, note.id, column.key)
  if (value === undefined || value === null) return null
  if (Array.isArray(value)) return value.length === 0 ? null : value.join(', ')
  return value as Sortable
}

const isFilled = (value: Sortable) => value !== null && value !== ''

function passes(value: Sortable, filter: TableFilter): boolean {
  if (filter === 'filled') return isFilled(value)
  if (filter === 'empty') return !isFilled(value)
  if (filter === 'checked') return value === true
  if (filter === 'unchecked') return value !== true
  return value === NOTE_STATUSES.indexOf(filter)
}

function compare(a: Sortable, b: Sortable, collator: Pick<Intl.Collator, 'compare'>): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return collator.compare(String(a), String(b))
}

/**
 * The rows the table shows: the view's notes through the filters, in the sorted column's order (empty
 * cells last either way, then the view's order), else the view's.
 */
export function tableRows(
  notes: readonly NoteSummary[],
  columns: readonly TableColumn[],
  properties: ReadonlyMap<string, Properties>,
  settings: TableSettings,
  tagNames: (note: NoteSummary) => readonly string[],
  collator: Pick<Intl.Collator, 'compare'>,
  books?: ReadonlyMap<string, string>,
): readonly NoteSummary[] {
  if (!settings.sort && !Object.keys(settings.filters).length) return notes
  const byId = new Map<string, TableColumn>(columns.map((c) => [c.id, c]))
  const filters = Object.entries(settings.filters).flatMap(([id, filter]) => {
    const column = byId.get(id)
    return column ? [{ column, filter }] : []
  })
  const kept =
    filters.length === 0
      ? notes
      : notes.filter((note) =>
          filters.every(({ column, filter }) =>
            passes(cellOf(note, column, properties, tagNames, books), filter),
          ),
        )
  const sorted = settings.sort && byId.get(settings.sort.column)
  if (!sorted) return kept
  const sign = settings.sort!.descending ? -1 : 1
  const keyed = kept.map((note, index) => ({
    note,
    index,
    value: cellOf(note, sorted, properties, tagNames, books),
  }))
  keyed.sort((a, b) => {
    const aEmpty = !isFilled(a.value)
    const bEmpty = !isFilled(b.value)
    if (aEmpty || bEmpty) return aEmpty === bEmpty ? a.index - b.index : aEmpty ? 1 : -1
    return sign * compare(a.value, b.value, collator) || a.index - b.index
  })
  return keyed.map((k) => k.note)
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

/** Keep ordinary comma-separated input, allowing double-quoted values to contain commas. */
function listItems(text: string): string[] {
  const items: string[] = []
  const quoted = /\s*"((?:[^"]|"")*)"\s*(?:,|$)/y
  let at = 0
  while (at < text.length) {
    quoted.lastIndex = at
    const match = quoted.exec(text)
    if (match) {
      items.push(match[1]!.replaceAll('""', '"'))
      at = quoted.lastIndex
      continue
    }
    const comma = text.indexOf(',', at)
    const end = comma === -1 ? text.length : comma
    const item = text.slice(at, end).trim()
    if (item) items.push(item)
    at = end + 1
  }
  return items
}

function listItem(item: string): string {
  if (item !== '' && item.trim() === item && !/[",]/.test(item)) return item
  return '"' + item.replaceAll('"', '""') + '"'
}

/** The value a cell writes. Clearing the field writes null. */
export function parseCell(type: PropertyType, text: string): PropertyValue {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (type === 'list') return listItems(trimmed)
  if (type === 'number' && NUMBER.test(trimmed)) {
    const number = Number(trimmed)
    // Preserve out-of-range values verbatim, as with other text entered in a number column.
    if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number)))
      return trimmed
    if (number === 0 && /[1-9]/.test(trimmed.split(/[eE]/, 1)[0]!)) return trimmed
    return number
  }
  return type === 'text' ? text.replace(/[\r\n\u2028\u2029]+/g, ' ') : trimmed
}

/** A cell's value as its editor starts with it. */
export function editText(value: PropertyValue | undefined): string {
  if (value === undefined || value === null) return ''
  return Array.isArray(value) ? value.map(listItem).join(', ') : String(value)
}

export function withFilter(
  settings: TableSettings,
  column: string,
  filter: TableFilter | undefined,
): TableSettings {
  const { [column]: _, ...others } = settings.filters
  return { ...settings, filters: filter ? { ...others, [column]: filter } : others }
}

const FILTERS: readonly string[] = [
  'filled',
  'empty',
  'checked',
  'unchecked',
] satisfies TableFilter[]
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

export function readTableSettings(value: unknown): TableSettings {
  if (!isRecord(value)) return NO_SETTINGS
  const sort =
    isRecord(value['sort']) && typeof value['sort']['column'] === 'string'
      ? { column: value['sort']['column'], descending: value['sort']['descending'] === true }
      : undefined
  const filters: Record<string, TableFilter> = {}
  if (isRecord(value['filters'])) {
    for (const [column, filter] of Object.entries(value['filters'])) {
      if (
        typeof filter === 'string' &&
        (FILTERS.includes(filter) ||
          (column === 'field:status' && STATUS_FILTERS.some((status) => status === filter)))
      )
        filters[column] = filter as TableFilter
    }
  }
  const fields = strings(value['extraFields'])
  const extraFields = EXTRA_FIELDS.filter((field) => fields.includes(field))
  const order = [...new Set(strings(value['order']))].filter((id) =>
    id.startsWith('property:')
      ? validPropertyKey(id.slice('property:'.length))
      : id !== 'field:title' &&
        [...FIELDS, ...EXTRA_FIELDS].some((field) => id === 'field:' + field),
  )
  return {
    sort,
    filters,
    hidden: strings(value['hidden']),
    extraFields: extraFields.length ? extraFields : undefined,
    added: strings(value['added']).slice(0, 200),
    order: order.length ? order : undefined,
  }
}

/** Views whose table settings are kept, the one changed last at the end. */
const VIEWS_KEPT = 100
const STORE_KEY = 'devot.tables'

type KeyValue = Pick<Storage, 'getItem' | 'setItem'>

/** Each view's table settings, kept for the install; storage failures mean none. */
export function tableSettingsStore(storage: KeyValue | undefined) {
  const all = (): Record<string, unknown> => {
    try {
      const value: unknown = JSON.parse(storage?.getItem(STORE_KEY) ?? '{}')
      return isRecord(value) ? value : {}
    } catch {
      return {}
    }
  }
  const write = (entries: [string, unknown][]) => {
    try {
      storage?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(entries.slice(-VIEWS_KEPT))))
    } catch {
      console.warn('W_TABLE_SETTINGS_SAVE_FAILED')
    }
  }
  // Earlier versions used the transient list selection key, which contains the whole query.
  const stable = (view: string) => !view.startsWith('search|')
  return {
    forgetSearches() {
      const entries = Object.entries(all())
      const kept = entries.filter(([id]) => stable(id))
      if (kept.length !== entries.length) write(kept)
    },
    load: (view: string): TableSettings =>
      stable(view) ? readTableSettings(all()[view]) : NO_SETTINGS,
    save(view: string, settings: TableSettings) {
      if (!stable(view)) return
      const kept = Object.entries(all()).filter(([id]) => id !== view && stable(id))
      write([...kept, [view, settings]])
    },
  }
}
