import { currentSources, narrowAccess } from './aiAccess'
import { storedHead } from './frontMatterHead'
import { SEARCH_LIMIT } from './search'
import type { BookRecord, NoteQuery, NoteSummary, StorageAdapter } from './storage'
import type { PropertyValue } from './propertyTypes'

function matches(value: PropertyValue | undefined, expected: string | undefined) {
  if (value === undefined) return false
  if (expected === undefined) return true
  if (Array.isArray(value)) return value.includes(expected)
  return String(value ?? '') === expected
}

// Native search owns scope, ordering and full-text matching. Only the core knows
// the table's YAML rules. Keep paging in rank order until enough matches survive.
export async function queryNotes(
  storage: StorageAdapter,
  query: NoteQuery,
  limit: number,
  grants?: Map<string, BookRecord>,
): Promise<NoteSummary[]> {
  const { properties, ...base } = query
  if (!properties?.length) return storage.searchNotes(query, limit)
  const { propertyIndexFor } = await import('./properties')
  const index = propertyIndexFor(storage)
  const result: NoteSummary[] = []
  const seen = new Set<string>()
  const positive = properties.find((p) => !p.negate)
  const size = SEARCH_LIMIT + 1
  for (let offset = 0; result.length < limit; offset += size) {
    const page = await storage.searchNotes(base, size, offset)
    const fresh = page.filter((n) => !seen.has(n.id))
    if (!fresh.length) break
    for (const n of fresh) seen.add(n.id)
    const candidates = grants ? await currentSources(storage, grants, fresh) : fresh
    if (grants && !grants.size) return []
    const ids = candidates.map((n) => n.id)
    const heads = new Map<string, string>()
    for (const row of ids.length ? await storage.getHeads(ids) : []) {
      const fenced = storedHead(row)
      if (fenced !== null) heads.set(row.id, fenced)
    }
    // A move, edit or trash can land between the ranked read and the head read.
    const live = new Map((ids.length ? await storage.getSummaries(ids) : []).map((n) => [n.id, n]))
    if (grants) narrowAccess(grants, await storage.listBooks())
    for (const note of candidates) {
      if (grants && (note.bookId === null || !grants.has(note.bookId))) continue
      const now = live.get(note.id)
      if (now?.bodyVersion !== note.bodyVersion || now.bookId !== note.bookId) continue
      const head = heads.get(note.id)
      const row = head === undefined ? undefined : index.lookup(note.id, head)
      if (
        !properties.every(({ key, value, negate }) => {
          const actual = row && Object.hasOwn(row.values, key) ? row.values[key] : undefined
          return matches(actual, value) !== negate
        })
      )
        continue
      const at = positive && row?.offsets.get(positive.key)
      result.push(
        positive && at !== undefined ? { ...note, property: { key: positive.key, at } } : note,
      )
      if (result.length >= limit) break
    }
    if (page.length < size) break
  }
  return result
}
