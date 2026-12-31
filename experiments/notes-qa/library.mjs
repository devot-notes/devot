import { libraryBody, libraryBooks, bookOf } from '../../scripts/bench/fixtures.ts'
import { foldText } from '../../src/core/search.ts'
import { seedClient } from '../../src/core/notes/body.ts'

// The same fixture ordinal and ID scheme as scripts/bench/run.ts. Book
// assignment depends on scale, the identity and body of a note do not.
const prefix = 'org.devot.notes.nshqa.batchqa.v15.note.'
const idFor = (n) => '0192a6f0-0000-7000-8000-' + String(n).padStart(12, '0')
const stamp = Date.UTC(2026, 0, 1)
function check(n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 10000) throw Error('Not a fixture')
}
export function libraryNote(n) {
  check(n)
  const text = libraryBody(n - 1)
  return {
    number: n,
    title: 'Note ' + n,
    key: prefix + n,
    client: seedClient(idFor(n), text),
    read: () => text,
  }
}
export function libraryNumber(key) {
  if (!key.startsWith(prefix)) return null
  const n = Number(key.slice(prefix.length))
  return Number.isSafeInteger(n) && n > 0 && n <= 10000 && prefix + n === key ? n : null
}
// Copy only the bounded prefix. Never keep a dependency on the full editor string.
export const preview = (text) =>
  Array.from(text.slice(0, 256))
    .join('')
    .replace(/[\ud800-\udbff]$/, '')
    .replace(/\s+/gu, ' ')
    .trim()
function row(n, books, excerpt, changed = false) {
  const index = bookOf(n - 1, books.length)
  const book = index === null ? null : books[index]
  const title = 'Note ' + n
  const label = book?.name ?? 'Unfiled'
  const time = stamp - n * 60000
  return {
    n,
    id: idFor(n),
    title,
    bookId: book?.id ?? null,
    book: label,
    createdAt: time,
    updatedAt: time,
    changed,
    excerpt,
    haystack: foldText(title + '\n' + label + '\n' + excerpt),
  }
}
function accepts(item, query, big) {
  return (!big || item.book === 'Big notebook') && item.haystack.includes(query)
}
function lowerBound(items, n) {
  let lo = 0,
    hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].n < n) lo = mid + 1
    else hi = mid
  }
  return lo
}
// NSH treats a list source as immutable. Keep only the numeric predecessor
// token for spliceFrom, never a chain of old query snapshots.
function snapshot(items, version, change) {
  return {
    version,
    length: items.length,
    at: (i) => items[i],
    spliceFrom: (before) => (before.version === version - 1 ? change : undefined),
  }
}
export function createLibrary() {
  let books = [],
    rows = [],
    results = [],
    query = '',
    big = false,
    version = 0
  const changes = new Map()
  let view = snapshot(results, version)
  function publish(items, span) {
    results = items
    view = snapshot(items, ++version, span)
    return view
  }
  function configure(count) {
    if (count !== 1000 && count !== 10000) throw Error('Unknown library')
    if (rows.length === count) return view
    books = libraryBooks(count)
    rows = Array.from({ length: count }, (_, i) =>
      row(i + 1, books, changes.get(i + 1) ?? libraryBody(i), changes.has(i + 1)),
    )
    return publish(rows.filter((r) => accepts(r, query, big)))
  }
  function filter(raw, onlyBig) {
    const needle = foldText(raw.trim())
    if (needle === query && onlyBig === big) return view
    const candidates = needle.startsWith(query) && (!big || onlyBig) ? results : rows
    query = needle
    big = onlyBig
    // Narrowing can only drop rows. Defer allocation and notification
    // until the first exclusion. The next save still uses the new query.
    if (candidates === results) {
      let kept = null
      for (let i = 0; i < candidates.length; i++) {
        const item = candidates[i]
        if (accepts(item, query, big)) {
          if (kept) kept.push(item)
        } else if (!kept) kept = candidates.slice(0, i)
      }
      return kept ? publish(kept) : view
    }
    return publish(candidates.filter((r) => accepts(r, query, big)))
  }
  function saved(n, text) {
    check(n)
    const excerpt = preview(text)
    changes.set(n, excerpt)
    if (n > rows.length) return view
    const next = row(n, books, excerpt, true)
    rows[n - 1] = next
    const at = lowerBound(results, n)
    const remove = results[at]?.n === n ? 1 : 0
    const insert = accepts(next, query, big) ? [next] : []
    if (!remove && !insert.length) return view
    const items = results.slice()
    items.splice(at, remove, ...insert)
    return publish(items, [at, remove, insert.length])
  }
  return { configure, filter, saved, current: () => view }
}
