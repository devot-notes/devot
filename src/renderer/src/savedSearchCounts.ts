import { summaryMatcher } from '../../core/savedSearches'
import { needsSearchIndex } from '../../core/search'
import type { NoteQuery, NoteSummary } from '../../core/storage'
import { changedInPlace } from './listUpdates'

type Notes = readonly NoteSummary[]
type Query = { search: { id: string; name: string }; resolved: NoteQuery[] }
type Counter = { matches: (note: NoteSummary) => boolean; count: number }

function smallChanges(was: Notes, next: Notes) {
  if (was === next) return { removed: [], added: [] }
  if (was.length === next.length) {
    const changed = changedInPlace(was, next)
    return (
      changed && { removed: changed.map(([old]) => old), added: changed.map(([, note]) => note) }
    )
  }
  // A note entering or leaving a workspace shifts all the rows behind it.
  const shorter = Math.min(was.length, next.length)
  let start = 0
  let end = 0
  while (start < shorter && was[start] === next[start]) start++
  while (end < shorter - start && was[was.length - 1 - end] === next[next.length - 1 - end]) end++
  if (Math.max(was.length, next.length) - start - end > 64) return
  return {
    removed: was.slice(start, was.length - end),
    added: next.slice(start, next.length - end),
  }
}

function total(notes: Notes, matches: Counter['matches']) {
  let count = 0
  for (const note of notes) if (matches(note)) count++
  return count
}

/**
 * Memoize a single snapshot per window. Saved rows sharing a resolved predicate
 * share its total. Re-resolving a tag or workspace produces a new key as needed.
 * Summaries never determine text, property or link counts.
 */
export function createSavedSearchCounter() {
  let last: Notes = []
  let previous = new Map<string, Counter>()
  const keys = new WeakMap<NoteQuery[], string>()
  return (notes: Notes, queries: readonly Query[]) => {
    const changed = previous.size && queries.length ? smallChanges(last, notes) : undefined
    const next = new Map<string, Counter>()
    const countOf = (resolved: NoteQuery[]) => {
      if (!resolved.length) return 0
      if (resolved.some(needsSearchIndex)) return null
      let key = keys.get(resolved)
      if (!key) {
        key = JSON.stringify(resolved)
        keys.set(resolved, key)
      }
      const shared = next.get(key)
      if (shared) return shared.count
      const saved = previous.get(key)
      const matches = saved?.matches ?? summaryMatcher(resolved)!
      const count =
        saved && changed
          ? saved.count - total(changed.removed, matches) + total(changed.added, matches)
          : total(notes, matches)
      next.set(key, { matches, count })
      return count
    }
    const rows = queries.map(({ search, resolved }) => ({
      id: search.id,
      name: search.name,
      count: countOf(resolved),
    }))
    last = next.size ? notes : []
    previous = next
    return rows
  }
}
