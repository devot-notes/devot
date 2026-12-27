type Rows = readonly { id: string }[]

export interface ListIndex {
  order: readonly string[]
  indexOf: ReadonlyMap<string, number>
}

export type RowKeys = readonly string[] | ListIndex
export const rowIds = (keys: RowKeys) => ('order' in keys ? keys.order : keys)

function sameOrder(order: readonly string[], groups: readonly Rows[]): boolean {
  let at = 0
  for (const group of groups) {
    for (let i = 0; i < group.length; i++) if (order[at++] !== group[i]!.id) return false
  }
  return true
}

/** Retain just the sequence of IDs while edits preserve navigation order. */
export function createListOrder() {
  let previous: string[] = []
  return (groups: readonly Rows[]) => {
    const length = groups.reduce((n, group) => n + group.length, 0)
    if (previous.length === length && sameOrder(previous, groups)) return previous
    const order = new Array<string>(length)
    let at = 0
    for (const group of groups) {
      for (let i = 0; i < group.length; i++) order[at++] = group[i]!.id
    }
    previous = order
    return order
  }
}

/** Keep a single index of immutable IDs, never the previous row data. */
export function createListIndex() {
  const ids = createListOrder()
  let last: ListIndex | undefined
  return (groups: readonly Rows[]): ListIndex => {
    const order = ids(groups)
    if (last?.order === order) return last
    const indexOf = new Map<string, number>()
    for (let i = 0; i < order.length; i++) indexOf.set(order[i]!, i)
    last = { order, indexOf }
    return last
  }
}

/** Look up IDs in existing immutable rows. Only enumeration needs the
 * additional map. An undefined value always means a missing ID. */
export function listLookup<T>(
  lookup: (id: string) => T | undefined,
  collect: () => ReadonlyMap<string, T>,
  count?: number,
): ReadonlyMap<string, T> {
  let entries: ReadonlyMap<string, T> | undefined
  const all = () => (entries ??= collect())
  const result: ReadonlyMap<string, T> = {
    get size() {
      return count ?? all().size
    },
    get: (id) => (entries ? entries.get(id) : lookup(id)),
    has: (id) => (entries ? entries.has(id) : lookup(id) !== undefined),
    entries: () => all().entries(),
    keys: () => all().keys(),
    values: () => all().values(),
    forEach: (fn, receiver) => all().forEach((item, id) => fn.call(receiver, item, id, result)),
    [Symbol.iterator]: () => all()[Symbol.iterator](),
  }
  return result
}

function lastWithId<T extends { id: string }>(rows: readonly T[], id: string) {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.id === id) return rows[i]
  }
  return undefined
}

/** Share positions across edits without mutating older lookup snapshots.
 * Later rows take precedence just as they do in a newly constructed Map. */
export function createRowLookup<T extends { id: string }>() {
  let build: ReturnType<typeof createListIndex> | undefined
  return (rows: readonly T[], extra: readonly T[]) => {
    // Startup usually needs only the open note. Index the library on the
    // second distinct lookup, then reuse positions across edits.
    let indexOf = build?.([rows, extra]).indexOf
    let recent: string | undefined
    let found: T | undefined
    return listLookup<T>(
      (id) => {
        if (!indexOf) {
          if (id === recent) return found
          if (recent === undefined) {
            recent = id
            found = lastWithId(extra, id) ?? lastWithId(rows, id)
            return found
          }
          build ??= createListIndex()
          indexOf = build([rows, extra]).indexOf
        }
        const at = indexOf.get(id)
        if (at === undefined) return
        return at < rows.length ? rows[at] : extra[at - rows.length]
      },
      () => {
        const all = new Map<string, T>()
        for (const row of rows) all.set(row.id, row)
        for (const row of extra) all.set(row.id, row)
        return all
      },
      indexOf?.size,
    )
  }
}

interface Header {
  section: 'pinned' | 'others' | 'related'
  key: string
  at: number
}

export type ListEntry = Header | number

/** Selection and movement see notes only. The virtual viewport includes
 * at most three section headers. Translate only entries it actually draws. */
export function listEntries({ order, indexOf }: ListIndex, pinned: number, listed: number) {
  const headers: Header[] = []
  const insert = (section: Header['section'], row: number) => {
    headers.push({ section, key: 'section:' + section, at: row + headers.length })
  }
  if (pinned) insert('pinned', 0)
  if (pinned && pinned < listed) insert('others', pinned)
  if (listed < order.length) insert('related', listed)
  if (!headers.length) return { entryOrder: order, entryAt: indexOf, entry: (i: number) => i }

  const entryOrder = order.slice()
  for (const header of headers) entryOrder.splice(header.at, 0, header.key)
  const entryAt = listLookup<number>(
    (key) => {
      let at = indexOf.get(key)
      if (at === undefined) return headers.find((h) => h.key === key)?.at
      for (const header of headers) if (at >= header.at) at++
      return at
    },
    () => {
      const positions = new Map<string, number>()
      for (const [i, key] of entryOrder.entries()) positions.set(key, i)
      return positions
    },
    entryOrder.length,
  )
  function entry(i: number): ListEntry {
    let row = i
    for (const header of headers) {
      if (header.at === i) return header
      if (header.at < i) row--
    }
    return row
  }
  return { entryOrder, entryAt, entry }
}
