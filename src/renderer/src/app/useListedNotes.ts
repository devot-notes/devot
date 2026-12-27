import { useMemo, useState } from 'react'
import type { BookRecord, NoteSummary } from '../../../core'
import { bookWithDescendants } from '../../../core/books'
import { noteOrder } from '../../../core/sort'
import { filterNotes, noteGroups, type NoteFilter } from '../../../core/tags'
import { changedInPlace, countsAlike, movedInOrder, promotedEdit } from '../listUpdates'
import { applyOrder, sortView, type ListOrder } from '../noteSort'

/**
 * `notes`, or the list kept from an earlier render while the notes count
 * alike (`countsAlike`): a save changes a note's date and text, not its
 * counts, so the counts are not taken again. Read its notes' counted fields only.
 */
export function useCountedNotes(notes: NoteSummary[]): NoteSummary[] {
  // A text edit keeps an older list for counts. Compare that pair once,
  // even while selection and other window state keep changing.
  const [kept, keep] = useState(notes)
  const same = useMemo(
    () =>
      kept === notes || changedInPlace(kept, notes)?.every(([was, now]) => countsAlike(was, now)),
    [kept, notes],
  )
  if (same) return kept
  keep(notes)
  return notes
}

type Grouped = ReturnType<typeof noteGroups<NoteSummary>>
type View = readonly [
  books: readonly BookRecord[],
  bookId: string | null,
  by: NoteFilter | null,
  order: ListOrder,
  locales: readonly string[],
]

type Edit = readonly [NoteSummary, NoteSummary]
type Cached = { groups: Grouped; relevance: boolean; pending?: Map<string, Edit> }
type ViewCache = {
  notes: readonly NoteSummary[]
  books: readonly BookRecord[]
  entries: Map<string, Cached>
  last?: { view: View; groups: Grouped }
}

const byBookIndex = new WeakMap<readonly NoteSummary[], Map<string | null, NoteSummary[]>>()

function notesByBook(notes: readonly NoteSummary[]): Map<string | null, NoteSummary[]> {
  let index = byBookIndex.get(notes)
  if (!index) {
    index = new Map()
    for (const note of notes) {
      let bucket = index.get(note.bookId)
      if (!bucket) {
        bucket = []
        index.set(note.bookId, bucket)
      }
      bucket.push(note)
    }
    byBookIndex.set(notes, index)
  }
  return index
}

function fastBookFilter(
  notes: NoteSummary[],
  books: readonly BookRecord[],
  bookId: string | null,
  by: NoteFilter | null,
): NoteSummary[] {
  let rows = notes
  if (bookId !== null) {
    const ids = bookWithDescendants(books, bookId)
    rows =
      ids.size === 1
        ? (notesByBook(notes).get(bookId) ?? [])
        : notes.filter((n) => n.bookId !== null && ids.has(n.bookId))
  }
  return by === null ? rows : filterNotes(rows, books, { bookId: null, by })
}

const VIEW_CACHE_LIMIT = 12
const MAX_PENDING = 64

/** Keep a single pair per edited ID per inactive view. A revisit only needs
 * its original row and the latest summary. Membership changes, including
 * moves between notebooks, are checked against that view before display. */
function advance(cache: ViewCache, notes: NoteSummary[], books: readonly BookRecord[]) {
  if (cache.notes === notes && cache.books === books) return []
  const edited = cache.books === books ? changedInPlace(cache.notes, notes, MAX_PENDING) : undefined
  const promoted = !edited && cache.books === books ? promotedEdit(cache.notes, notes) : undefined
  const changes = promoted ? [promoted] : edited
  cache.notes = notes
  cache.books = books
  if (!changes) {
    cache.entries.clear()
    return
  }
  if (!changes.length) return edited
  for (const [key, entry] of cache.entries) {
    // Relevance follows source order. A promoted row may change its place
    // there even if the summary itself is unchanged.
    if (promoted && entry.relevance) {
      cache.entries.delete(key)
      continue
    }
    const pending = (entry.pending ??= new Map<string, Edit>())
    for (const change of changes) {
      const [was, next] = change
      const first = pending.get(was.id)
      pending.set(was.id, first ? [first[0], next] : change)
      if (pending.size > MAX_PENDING) {
        cache.entries.delete(key)
        break
      }
    }
  }
  // Only cached, explicitly sorted entries can reuse a promoted row.
  // Other views need a fresh pass in the new source order.
  return edited
}

function viewCacheKey(
  bookId: string | null,
  by: NoteFilter | null,
  order: ListOrder,
  locales: readonly string[],
): string | null {
  // Agent filters have live membership independent of the note summaries.
  if (by?.kind === 'agent') return null
  const filter = sortView({ search: false, bookId: null, filter: by })
  const orderKey = order === 'relevance' ? 'relevance' : `${order.key}:${order.direction}`
  return `${bookId ?? ''}\u0000${filter}\u0000${orderKey}\u0000${locales.join(',')}`
}

// Dates reverse in full, including their ID tie-breaker. Titles keep each
// collating tie newest-first and all untitled notes at the end in either
// direction. A pair already in the requested order belongs to the same run.
function reverseOrder(
  rows: NoteSummary[],
  order: Exclude<ListOrder, 'relevance'>,
  locales: readonly string[],
): NoteSummary[] {
  const result = rows.slice()
  if (order.key !== 'title') return result.reverse()
  const compare = noteOrder<NoteSummary>(order, locales)
  let end = rows.length
  while (end && !rows[end - 1]!.title) end--
  let from = 0
  for (let to = 1; to <= end; to++) {
    if (to < end && compare(rows[to - 1]!, rows[to]!) <= 0) continue
    for (let i = from; i < to; i++) result[end - to + i - from] = rows[i]!
    from = to
  }
  return result
}

function newGroups(notes: NoteSummary[], view: View, cache: ViewCache): Grouped {
  const [books, bookId, by, order, locales] = view
  function ready(scope: string | null, filter: NoteFilter | null, sort: ListOrder) {
    const key = viewCacheKey(scope, filter, sort, locales)
    if (key === null) return
    const hit = cache.entries.get(key)
    return hit && !hit.pending ? hit.groups : undefined
  }

  // Project the current order onto a narrower scope. Filtering in place
  // preserves all sort ties, including untitled and locale-equivalent rows.
  const scoped = by && ready(bookId, null, order)
  const broader = scoped ?? (bookId !== null ? ready(null, null, order) : undefined)
  if (broader) {
    const scope = scoped ? null : bookId
    return {
      pinned: fastBookFilter(broader.pinned, books, scope, by),
      others: fastBookFilter(broader.others, books, scope, by),
    }
  }
  if (order !== 'relevance') {
    const prior = ready(bookId, by, {
      key: order.key,
      direction: order.direction === 'asc' ? 'desc' : 'asc',
    })
    if (prior)
      return {
        pinned: reverseOrder(prior.pinned, order, locales),
        others: reverseOrder(prior.others, order, locales),
      }
  }
  return noteGroups(applyOrder(fastBookFilter(notes, books, bookId, by), order, locales))
}

function groupsOf(notes: NoteSummary[], view: View, cache: ViewCache): Grouped {
  const [books, bookId, by, order, locales] = view
  const edited = advance(cache, notes, books)
  const key = viewCacheKey(bookId, by, order, locales)
  const hit = key === null ? undefined : cache.entries.get(key)
  const same = cache.last?.view.every((part, i) => part === view[i])
  const was = hit ?? (same ? cache.last : undefined)
  const changed = hit ? (hit.pending ? [...hit.pending.values()] : []) : edited
  let groups: Grouped
  const membership = changed?.some(([a, b]) => !countsAlike(a, b))
  if (was && changed?.length === 0) groups = was.groups
  else if (!was || !changed || (membership && order === 'relevance')) {
    groups = newGroups(notes, view, cache)
  } else {
    const compare = order === 'relevance' ? undefined : noteOrder<NoteSummary>(order, locales)
    // A pin, tag or status change can move a note between groups or in or out
    // of this view. Filter only the edited summaries, then insert them by
    // the same total order as a fresh sort.
    const included = membership
      ? noteGroups(
          filterNotes(
            changed.map(([, next]) => next),
            books,
            { bookId, by },
          ),
        )
      : undefined
    const pinned = movedInOrder(
      was.groups.pinned,
      changed,
      compare,
      included && new Set(included.pinned),
    )
    const others = movedInOrder(
      was.groups.others,
      changed,
      compare,
      included && new Set(included.others),
    )
    groups =
      pinned === was.groups.pinned && others === was.groups.others ? was.groups : { pinned, others }
  }
  cache.last = { view, groups }
  if (key !== null) {
    cache.entries.delete(key)
    cache.entries.set(key, { groups, relevance: order === 'relevance' })
    if (cache.entries.size > VIEW_CACHE_LIMIT) {
      cache.entries.delete(cache.entries.keys().next().value!)
    }
  }
  return groups
}

/**
 * The notes of a view (`bookId`, `by`) in `order`, pinned ones apart. A save
 * changes a few notes in their places, and only those move, so a large
 * library is not sorted again for each.
 */
export function useNoteGroups(
  notes: NoteSummary[],
  books: readonly BookRecord[],
  bookId: string | null,
  by: NoteFilter | null,
  order: ListOrder,
  locales: readonly string[],
): Grouped {
  const [group] = useState(() => {
    const cache: ViewCache = { notes: [], books: [], entries: new Map() }
    return (list: NoteSummary[], view: View) => groupsOf(list, view, cache)
  })
  return useMemo(
    () => group(notes, [books, bookId, by, order, locales]),
    [notes, books, bookId, by, order, locales, group],
  )
}
