import { escapeRegExp } from '../../../core/escapeRegExp'
import { fileUri } from '../../../core/files'
import { isHighSurrogate, lineFeeds } from '../../../core/text'

// A text-heavy PDF can expand well beyond its attachment size. Keep only a few
// pages of plain text per open viewer. Neither PDF actions nor markup are used.
export const MAX_PAGE_CHARS = 96_000
export const MAX_PAGE_ITEMS = 24_000
export const MAX_QUERY_CHARS = 200

export interface PageContent {
  recognized?: boolean
  text: string
  partial: boolean
}
interface Item {
  str: string
  hasEOL?: boolean
}
type ReadPage = (page: number) => Promise<PageContent>

function accumulator() {
  let length = 0
  let count = 0
  let partial = false
  const parts: string[] = []
  function append(items: readonly Item[]) {
    for (const item of items) {
      if (++count > MAX_PAGE_ITEMS) {
        partial = true
        break
      }
      if (typeof item.str !== 'string') continue
      const room = MAX_PAGE_CHARS - length
      if (item.str.length > room) {
        const cut = room > 0 && isHighSurrogate(item.str.charCodeAt(room - 1)) ? room - 1 : room
        parts.push(item.str.slice(0, cut))
        partial = true
        break
      }
      length += item.str.length
      parts.push(item.str)
      if (item.hasEOL) {
        if (length === MAX_PAGE_CHARS) {
          partial = true
          break
        }
        parts.push('\n')
        length++
      }
    }
    return partial
  }
  function result(): PageContent {
    const text = lineFeeds(parts.join(''))
      .split('\n')
      .map((line) => line.replace(/\s+/gu, ' ').trim())
      .filter(Boolean)
      .join('\n')
    return { text, partial }
  }
  return { append, result }
}

export async function readPage(page: {
  streamTextContent: () => ReadableStream<{ items: Item[] }>
  cleanup: () => boolean
}): Promise<PageContent> {
  try {
    const reader = page.streamTextContent().getReader()
    try {
      const buffer = accumulator()
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        if (buffer.append(chunk.value.items)) {
          await reader.cancel()
          break
        }
      }
      return buffer.result()
    } finally {
      reader.releaseLock()
    }
  } finally {
    page.cleanup()
  }
}

export function pageCache(load: ReadPage, limit = 12): ReadPage {
  const pages = new Map<number, Promise<PageContent>>()
  return (n) => {
    const hit = pages.get(n)
    if (hit) {
      pages.delete(n)
      pages.set(n, hit)
      return hit
    }
    const reading = load(n).catch((error: unknown) => {
      if (pages.get(n) === reading) pages.delete(n)
      throw error
    })
    pages.set(n, reading)
    if (pages.size > limit) pages.delete(pages.keys().next().value!)
    return reading
  }
}

// Scans have their own small, viewer-local cache. A document search can
// read those results but cannot initiate recognition or evict them with text pages.
export function pageReader(load: ReadPage, recognize: (page: number) => Promise<string>) {
  const plain = pageCache(load)
  const scans = new Map<number, Promise<PageContent>>()
  function read(n: number) {
    const cached = scans.get(n)
    if (!cached) return plain(n)
    scans.delete(n)
    scans.set(n, cached)
    return cached
  }
  function scan(n: number) {
    if (scans.has(n)) return read(n)
    const job = recognize(n)
      .then((raw) => {
        // The native reader supplies one overflow code point.
        const chars = [...raw]
        const text = lineFeeds(chars.slice(0, 20000).join(''))
          .split('\n')
          .map(normalizedQuery)
          .filter(Boolean)
          .join('\n')
        return { text, partial: chars.length > 20000, recognized: true }
      })
      .catch((error: unknown) => {
        if (scans.get(n) === job) scans.delete(n)
        throw error
      })
    scans.set(n, job)
    if (scans.size > 12) scans.delete(scans.keys().next().value!)
    return job
  }
  return { read, scan }
}

export const normalizedQuery = (value: string) => value.trim().replace(/\s+/gu, ' ')

export function pageMatches(text: string, value: string): number[] {
  const query = normalizedQuery(value)
  if (!query || query.length > MAX_QUERY_CHARS) return []
  const pattern = new RegExp(escapeRegExp(query), 'giu')
  // Extraction already collapses spaces. Line breaks count as one space
  // during matching so the result offsets still index the displayed text.
  const starts: number[] = []
  for (const hit of text.replaceAll('\n', ' ').matchAll(pattern)) starts.push(hit.index)
  return starts
}

export type PageMatch =
  | { page: number; index: number; partial: boolean }
  | { partial: boolean; page?: never; index?: never }

export async function findMatch(
  read: ReadPage,
  pages: number,
  query: string,
  start: number,
  active: number | null,
  step: 1 | -1,
  signal: AbortSignal,
): Promise<PageMatch | undefined> {
  if (!normalizedQuery(query) || pages < 1) return { partial: false }
  let partial = false
  let firstCount = 0
  for (let offset = 0; offset < pages; offset++) {
    if (signal.aborted) return undefined
    const page = ((start - 1 + offset * step + pages) % pages) + 1
    let content: PageContent
    try {
      content = await read(page)
    } catch {
      partial = true
      continue
    }
    if (signal.aborted) return undefined
    partial ||= content.partial
    const count = pageMatches(content.text, query).length
    if (!offset) firstCount = count
    const index = !offset && active !== null ? active + step : step > 0 ? 0 : count - 1
    if (index >= 0 && index < count) return { page, index, partial }
  }
  if (signal.aborted) return undefined
  if (firstCount) return { page: start, index: step > 0 ? 0 : firstCount - 1, partial }
  return { partial }
}

export function quotePage(id: string, page: number, selection = '') {
  const reference = '[PDF · ' + page + '](' + fileUri(id) + '#page=' + page + ')'
  const text = lineFeeds(selection).trim()
  if (!text) return reference
  const lines = text.split('\n').map((line) => {
    // Preserve literal Markdown, including numbered lines copied from a list.
    const literal = line
      .replace(/[\\`*_{}[\]()<>#+!|~$&=-]/gu, (char) => '\\' + char)
      .replace(/^(\d{1,9})\.(?=\s|$)/u, '$1\\.')
    return literal ? '> ' + literal : '>'
  })
  return lines.join('\n') + '\n\n' + reference
}
