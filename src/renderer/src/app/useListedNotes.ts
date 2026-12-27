import { useMemo, useRef } from 'react'
import type { BookRecord, NoteSummary } from '../../../core'
import { bookWithDescendants } from '../../../core/books'
import { noteOrder } from '../../../core/sort'
import { filterNotes, noteGroups, type NoteFilter } from '../../../core/tags'
import { changedInPlace, countsAlike, movedInOrder } from '../listUpdates'
import { applyOrder, sortView, type ListOrder } from '../noteSort'
import { useKept } from '../stable'

/**
 * `notes`, or the list kept from an earlier render while the notes count
 * alike (`countsAlike`): a save changes a note's date and text, not its
 * counts, so the counts are not taken again. Read its notes' counted fields only.
 */
export function useCountedNotes(notes: NoteSummary[]): NoteSummary[] {
  return useKept(
    notes,
    (kept, next) =>
      changedInPlace(kept, next)?.every(([was, now]) => countsAlike(was, now)) ?? false,
  )
}

type Grouped = ReturnType<typeof noteGroups<NoteSummary>>
type View = readonly [
  books: readonly BookRecord[],
  bookId: string | null,
  by: NoteFilter | null,
  order: ListOrder,
  locales: readonly string[],
]

type Listed = { notes: readonly NoteSummary[]; view: View; groups: Grouped }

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
  if (bookId === null || by !== null) return filterNotes(notes, books, { bookId, by })
  const ids = bookWithDescendants(books, bookId)
  const index = notesByBook(notes)
  if (ids.size === 1) return index.get(bookId) ?? []
  const out: NoteSummary[] = []
  for (const note of notes) {
    if (note.bookId !== null && ids.has(note.bookId)) out.push(note)
  }
  return out
}

const VIEW_CACHE_LIMIT = 12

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

function groupsOf(
  notes: NoteSummary[],
  view: View,
  was: Listed | undefined,
  cache: {
    notes: readonly NoteSummary[]
    books: readonly BookRecord[]
    entries: Map<string, Grouped>
  },
): Grouped {
  const [books, bookId, by, order, locales] = view
  if (cache.notes !== notes || cache.books !== books) {
    cache.notes = notes
    cache.books = books
    cache.entries.clear()
  }
  const key = viewCacheKey(bookId, by, order, locales)
  if (key !== null) {
    const hit = cache.entries.get(key)
    if (hit) {
      cache.entries.delete(key)
      cache.entries.set(key, hit)
      return hit
    }
  }
  const changed = was?.view.every((part, i) => part === view[i])
    ? changedInPlace(was.notes, notes)
    : undefined
  let groups: Grouped
  const membership = changed?.some(([a, b]) => !countsAlike(a, b))
  if (!was || !changed || (membership && order === 'relevance')) {
    groups = noteGroups(applyOrder(fastBookFilter(notes, books, bookId, by), order, locales))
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
  if (key !== null) {
    cache.entries.set(key, groups)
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
  const last = useRef<Listed | undefined>(undefined)
  const cache = useRef<{
    notes: readonly NoteSummary[]
    books: readonly BookRecord[]
    entries: Map<string, Grouped>
  }>({ notes: [], books: [], entries: new Map() })
  return useMemo(() => {
    const view: View = [books, bookId, by, order, locales]
    // oxlint-disable-next-line react/refs -- Only the last list is kept; groups made from it are right for it, rendered or not.
    const groups = groupsOf(notes, view, last.current, cache.current)
    // oxlint-disable-next-line react/refs -- As above.
    last.current = { notes, view, groups }
    return groups
  }, [notes, books, bookId, by, order, locales])
}
