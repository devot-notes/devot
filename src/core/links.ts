// Note links: a standard Markdown link to `devot://note/<id>`. Links resolve
// by ID, so renaming a note never breaks them. The link index (the `links`
// table) holds, for every note, the notes its Markdown links to: every
// `devot://note/<UUIDv7>` in the body, wherever it appears. Migration 0007
// backfills with the same rule. Backlinks are read from it.
import { UUID_SOURCE, UUID_V7_SOURCE } from './ids'
import type { LinkPosition, NoteQuery, NoteSummary, StorageAdapter } from './storage'
import { TEMPLATES_BOOK_ID } from './templatesBook'

export const MAX_NOTE_LINKS = 10_000

const NOTE_LINK = new RegExp(`devot://note/(${UUID_V7_SOURCE})(?![0-9a-f-])`, 'g')

export function noteLinks(markdown: string): string[] {
  if (!markdown.includes('devot://note/')) return []
  const ids = new Set<string>()
  for (const match of markdown.matchAll(NOTE_LINK)) ids.add(match[1] as string)
  return [...ids].sort()
}

export function linkPosition(markdown: string, query: NoteQuery): LinkPosition | undefined {
  const targets = query.sets.find((s) => s.kind === 'link' && !s.negate)?.ids
  if (!targets) return undefined
  const wanted = new Set(targets)
  for (const match of markdown.matchAll(NOTE_LINK)) {
    const targetId = match[1]!
    if (wanted.has(targetId)) return { at: match.index, targetId }
  }
  return undefined
}

const neighborText = (text: string) =>
  text.replace(NOTE_LINK, '…').replace(/\[([^\]]*)\]\(…\)/g, '$1')

// Keep the exact UTF-16 offset for the editor. Only inspect the requested
// connection, even when the source has thousands of links on a single line.
export function linkContext(
  markdown: string,
  targetId: string,
  explicit?: { at: number; start: number; end: number; label: string },
) {
  for (const match of markdown.matchAll(NOTE_LINK)) {
    if (match[1] !== targetId || (explicit && match.index !== explicit.at)) continue
    const at = match.index
    const from = explicit?.start ?? at
    const end = explicit?.end ?? at + match[0].length
    // Include a guard on either side so a neighboring URI cut in half
    // never appears as a fragment of an ID in the excerpt.
    const radius = 96
    const guard = match[0].length
    let start = Math.max(0, from - radius)
    let stop = Math.min(markdown.length, end + radius)
    const base = Math.max(0, start - guard)
    for (const other of markdown.slice(base, stop + guard + 1).matchAll(NOTE_LINK)) {
      const a = base + other.index
      const b = a + other[0].length
      if (a < start && b > start) start = a
      if (a < stop && b >= stop) stop = markdown[b] === ')' ? b + 1 : b
    }
    if (start && /[\uDC00-\uDFFF]/.test(markdown[start]!)) start--
    if (stop < markdown.length && /[\uDC00-\uDFFF]/.test(markdown[stop]!)) stop++
    const left = markdown.slice(start, from).split(/[\r\n]/)
    const right = markdown.slice(end, stop).split(/[\r\n]/)
    let before = (start && left.length === 1 ? '…' : '') + left.at(-1)!
    let after = right[0]! + (stop < markdown.length && right.length === 1 ? '…' : '')
    const alias = !explicit && after.startsWith(')') && /!?\[((?:[^\]\\]|\\.)*)\]\($/.exec(before)
    if (alias) {
      before = before.slice(0, alias.index)
      after = after.slice(1)
    }
    return {
      at,
      before: neighborText(before),
      after: neighborText(after),
      label: (explicit?.label ?? (alias ? alias[1]! : '')).replace(/\\([[\]\\|*_~\x60<&])/g, '$1'),
    }
  }
  return null
}

export function linkLine(markdown: string, at: number, targetId: string) {
  const uri = noteUri(targetId)
  if (!markdown.startsWith(uri, at) || /[0-9a-f-]/.test(markdown.charAt(at + uri.length))) return
  let line = 1
  for (let i = 0; i < at; i++) if (markdown.charCodeAt(i) === 10) line++
  return line
}

export function noteUri(id: string): string {
  return `devot://note/${id}`
}

const NOTE_EMBED = new RegExp(
  `!\\[(?:[^\\]\\\\\\n]|\\\\.)*\\]\\(devot://note/(${UUID_V7_SOURCE})\\)`,
  'g',
)

/** Notes past this many embedded in one note show as links. */
export const MAX_NOTE_EMBEDS = 20

/** The notes `markdown` embeds (`![title](devot://note/<id>)`), sorted, at most MAX_NOTE_EMBEDS. */
export function noteEmbeds(markdown: string): string[] {
  if (!markdown.includes('devot://note/')) return []
  const ids = new Set<string>()
  for (const match of markdown.matchAll(NOTE_EMBED)) {
    ids.add(match[1] as string)
    if (ids.size === MAX_NOTE_EMBEDS) break
  }
  return [...ids].sort()
}

const NOTE_URI = new RegExp(`^devot://note/(${UUID_SOURCE})$`)

/** Undefined for any other address. */
export function noteIdOf(href: string): string | undefined {
  return NOTE_URI.exec(href)?.[1]
}

/** On one line, with the punctuation that would read as formatting, a table divider or HTML escaped, so a link's text shows as typed. */
export const linkText = (text: string) =>
  text
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[\\[\]|*`<~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|&(?=#?\w+;)/gu, (c) => `\\${c}`)

export const noteLink = (title: string, id: string): string =>
  `[${linkText(title)}](${noteUri(id)})`

export const noteEmbed = (title: string, id: string): string => `!${noteLink(title, id)}`

export const MAX_BACKLINKS = 200

/** Live notes only (never the Trash or Templates), the note itself left out, most recently updated first. */
export function findBacklinks(
  storage: Pick<StorageAdapter, 'listBacklinks'>,
  id: string,
): Promise<NoteSummary[]> {
  return storage.listBacklinks(id, TEMPLATES_BOOK_ID, MAX_BACKLINKS)
}
