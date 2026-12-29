// Changes to the note lists the window makes itself, without reloading them.
// Each keeps the objects of the notes that did not change (their rows then
// do not render again) and returns the same list when nothing changed.
import type { BookRecord, NoteSummary } from '../../core'
import { sameItems } from '../../core/arrays'
import { TEMPLATES_BOOK_ID } from '../../core/books'
import { filterNotes, type NoteFilter } from '../../core/tags'
import type { Selection } from './Sidebar'

/**
 * `list` with each note written since (`written`: its ID and new
 * `updatedAt`) dated as written. A write no newer than the date listed (an
 * earlier save landing late) changes nothing.
 */
export function withWrites<T extends NoteSummary>(
  list: T[],
  written: ReadonlyMap<string, number>,
): T[] {
  let changed = false
  const next = list.map((n) => {
    const at = written.get(n.id)
    if (at === undefined || at <= n.updatedAt) return n
    changed = true
    return { ...n, updatedAt: at }
  })
  return changed ? next : list
}

function sameNote(a: NoteSummary, b: NoteSummary): boolean {
  if (a === b) return true
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.bodyVersion === b.bodyVersion &&
    a.bookId === b.bookId &&
    a.status === b.status &&
    a.pinned === b.pinned &&
    a.excerpt === b.excerpt &&
    a.property?.at === b.property?.at &&
    a.property?.key === b.property?.key &&
    a.link?.at === b.link?.at &&
    a.link?.targetId === b.link?.targetId &&
    a.task?.at === b.task?.at &&
    a.task?.checked === b.task?.checked &&
    sameItems(a.tagIds, b.tagIds)
  )
}

/** The notes of `next` that are new objects, each with the one it replaced, when `next` lists the notes of `prev` in the same places and at most `most` of them changed. */
export function changedInPlace<T extends NoteSummary>(
  prev: readonly T[],
  next: readonly T[],
  most = 64,
): (readonly [was: T, now: T])[] | undefined {
  if (prev.length !== next.length) return undefined
  const changed: (readonly [T, T])[] = []
  for (let i = 0; i < next.length; i += 1) {
    const was = prev[i]!
    const now = next[i]!
    if (was === now) continue
    if (was.id !== now.id || changed.length === most) return undefined
    changed.push([was, now])
  }
  return changed
}

/** Whether a note counts in the same notebooks, statuses, tags and pinned notes, and passes the same filters. */
export const countsAlike = (a: NoteSummary, b: NoteSummary) =>
  a.bookId === b.bookId &&
  a.status === b.status &&
  a.pinned === b.pinned &&
  sameItems(a.tagIds, b.tagIds)

/**
 * `sorted` with each changed note in the place `compare` gives it, or in the
 * place of the one it replaced when the order is the given one (no
 * `compare`). For a sorted group whose membership changed, `members` holds
 * the replacements that belong in this group, including those newly added.
 */
export function movedInOrder<T>(
  sorted: T[],
  changed: readonly (readonly [was: T, now: T])[],
  compare?: (a: T, b: T) => number,
  members?: ReadonlySet<T>,
): T[] {
  let next = sorted
  for (const [was, now] of changed) {
    const at = next.indexOf(was)
    const include = compare && members ? members.has(now) : at >= 0
    if (at < 0 && !include) continue
    if (next === sorted) next = [...sorted]
    if (!compare) {
      next[at] = now
      continue
    }
    if (at >= 0) next.splice(at, 1)
    if (!include) continue
    let low = 0
    let high = next.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (compare(next[mid]!, now) < 0) low = mid + 1
      else high = mid
    }
    next.splice(low, 0, now)
  }
  return next
}

// A refresh after a save may place a single edited note ahead of older
// notes. Check the shifted range before building a map of all those IDs.
function changedSpan<T extends NoteSummary>(
  prev: readonly T[],
  next: readonly T[],
  same: (was: T, now: T) => boolean,
) {
  let from = 0
  const shortest = Math.min(prev.length, next.length)
  while (from < shortest && same(prev[from]!, next[from]!)) from++
  let tail = 0
  while (
    tail < shortest - from &&
    same(prev[prev.length - 1 - tail]!, next[next.length - 1 - tail]!)
  )
    tail++
  const until = next.length - tail
  let promoted: readonly [T, T] | undefined
  if (prev.length === next.length && until - from > 1 && prev[until - 1]!.id === next[from]!.id) {
    let i = from + 1
    while (i < until && same(prev[i - 1]!, next[i]!)) i++
    if (i === until) promoted = [prev[until - 1]!, next[from]!]
  }
  return { from, until, tail, promoted }
}

/** Only treat a move as one edit if every other row kept its exact object.
 * Ordered views can then replace that row without losing any fresh data. */
export function promotedEdit<T extends NoteSummary>(prev: readonly T[], next: readonly T[]) {
  if (prev.length !== next.length) return
  return changedSpan(prev, next, Object.is).promoted
}

function differingRows<T extends NoteSummary>(prev: readonly T[], next: readonly T[]) {
  const span = changedSpan(prev, next, sameNote)
  const before = new Map<string, T>()
  if (!span.promoted) {
    for (let i = span.from; i < prev.length - span.tail; i++) {
      const old = prev[i]!
      before.set(old.id, old)
    }
  }
  return { ...span, before }
}

/**
 * A reloaded list (`next`) with each note that did not change since `prev`
 * kept as its earlier object; `prev` itself when nothing changed at all.
 */
export function keepUnchanged<T extends NoteSummary>(prev: T[], next: T[]): T[] {
  if (prev === next) return prev
  if (!prev.length || !next.length) return prev.length === next.length ? prev : next
  const { from, until, before, promoted } = differingRows(prev, next)
  if (promoted) {
    const [was, now] = promoted
    const rows = prev.slice()
    rows.copyWithin(from + 1, from, until - 1)
    rows[from] = sameNote(was, now) ? was : now
    return rows
  }
  if (from === next.length && prev.length === next.length) return prev
  return next.map((n, i) => {
    if (i < from) return prev[i]!
    if (i >= until) return prev[i + prev.length - next.length]!
    const old = before.get(n.id)
    return old && sameNote(old, n) ? old : n
  })
}

function applySummaries<T extends NoteSummary>(
  list: T[],
  read: readonly T[],
  pending?: Set<string>,
) {
  if (!read.length) return list
  const byId = new Map(read.map((n) => [n.id, n]))
  let next = list
  for (let i = 0; i < list.length; i++) {
    const old = list[i]!
    const fresh = byId.get(old.id)
    if (!fresh) continue
    if (!sameNote(old, fresh)) {
      if (next === list) next = list.slice()
      next[i] = fresh
    }
    if (pending?.delete(old.id) && !pending.size) break
  }
  return next
}

/** `list` with the rows of the notes read again (`read`) in their places; notes it does not list are left out. */
export function withSummaries<T extends NoteSummary>(list: T[], read: readonly T[]): T[] {
  return applySummaries(list, read)
}

/** Patch a live library only if every requested ID was returned once and
 * is still a listed note. Only the requested IDs need a membership set. */
export function patchListed(
  list: NoteSummary[],
  ids: readonly string[],
  read: readonly NoteSummary[],
): NoteSummary[] | undefined {
  const pending = new Set(ids)
  if (read.length !== pending.size || read.some((n) => n.bookId === TEMPLATES_BOOK_ID)) return
  const next = applySummaries(list, read, pending)
  return pending.size ? undefined : next
}

/** The IDs of the notes listed in only one of `prev` and `next`, or listed differently. */
export function changedNotes(prev: readonly NoteSummary[], next: readonly NoteSummary[]): string[] {
  if (prev === next) return []
  const { from, until, before, promoted } = differingRows(prev, next)
  if (promoted) return sameNote(...promoted) ? [] : [promoted[1].id]
  const changed: string[] = []
  for (let i = from; i < until; i++) {
    const n = next[i]!
    const old = before.get(n.id)
    before.delete(n.id)
    if (!old || !sameNote(old, n)) changed.push(n.id)
  }
  return [...changed, ...before.keys()]
}

export function retitled<T extends NoteSummary>(list: T[], id: string, title: string): T[] {
  let changed = false
  const next = list.map((n) => {
    if (n.id !== id || n.title === title) return n
    changed = true
    return { ...n, title }
  })
  return changed ? next : list
}

export type ListView =
  | { kind: 'trash' }
  | { kind: 'templates' }
  | { kind: 'library'; bookId: string | null; filter: NoteFilter | null }

/**
 * Whether `view` lists the live note `note`: the Trash never does,
 * Templates lists templates only, and the library the other notes in its
 * notebook (or all of them) that match its filter.
 */
export function viewLists(
  view: ListView,
  note: NoteSummary,
  books: readonly BookRecord[],
): boolean {
  const template = note.bookId === TEMPLATES_BOOK_ID
  if (view.kind !== 'library') return view.kind === 'templates' && template
  if (template) return false
  return filterNotes([note], books, { bookId: view.bookId, by: view.filter }).length > 0
}

export function homeOf(note: Pick<NoteSummary, 'bookId'>): Selection {
  if (note.bookId === TEMPLATES_BOOK_ID) return { kind: 'templates' }
  return note.bookId ? { kind: 'book', id: note.bookId } : { kind: 'all' }
}

export function sameCounts<K>(a: ReadonlyMap<K, number>, b: ReadonlyMap<K, number>): boolean {
  if (a.size !== b.size) return false
  for (const [key, count] of a) if (b.get(key) !== count) return false
  return true
}

type SearchRow = { id: string; name: string; count: number | null }

/** The saved search rows show the same: a note write that changes no count renders no sidebar. */
export function sameSearchRows(a: readonly SearchRow[], b: readonly SearchRow[]): boolean {
  return (
    a.length === b.length &&
    a.every((row, i) => {
      const other = b[i]
      return other?.id === row.id && other.name === row.name && other.count === row.count
    })
  )
}
