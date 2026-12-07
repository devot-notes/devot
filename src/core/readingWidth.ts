// Per-note reading width override from YAML front matter (`width`, `reading-width`, or `readingWidth`).
import { READING_WIDTHS, type ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'

const WIDTH_LINE = /^(?:width|reading-width|readingWidth)[ \t]*:[ \t]*(.*)$/i

function parseWidthValue(raw: string): ReadingWidth | undefined {
  const withoutComment = raw.replace(/[ \t]+#.*$/, '').trim()
  const unquoted =
    (withoutComment.startsWith('"') && withoutComment.endsWith('"')) ||
    (withoutComment.startsWith("'") && withoutComment.endsWith("'"))
      ? withoutComment.slice(1, -1).trim()
      : withoutComment
  const lowered = unquoted.toLowerCase()
  return READING_WIDTHS.find((choice) => choice === lowered)
}

/** The per-note reading width set in front matter, or `undefined` when the note follows the global setting. */
export function noteReadingWidth(markdown: string): ReadingWidth | undefined {
  const head = frontMatterHead(markdown)
  if (head === null) return undefined
  const lines = head.split(/\r?\n/).slice(1, -1)
  let found: ReadingWidth | undefined
  for (const line of lines) {
    const match = WIDTH_LINE.exec(line)
    if (!match) continue
    found = parseWidthValue(match[1] ?? '')
  }
  return found
}

/**
 * Returns `markdown` with the front matter `width` property set to `width`, or removed when `width`
 * is `null` (dropping the front matter fences too when no other properties remain).
 */
export function withNoteReadingWidth(markdown: string, width: ReadingWidth | null): string {
  const head = frontMatterHead(markdown)
  if (head === null) {
    if (width === null) return markdown
    return `---\nwidth: ${width}\n---\n${markdown}`
  }
  const eol = head.includes('\r\n') ? '\r\n' : '\n'
  const lines = head.split(/\r?\n/)
  const open = lines[0] ?? '---'
  const close = lines[lines.length - 1] ?? '---'
  const inner = lines.slice(1, -1)
  const kept: string[] = []
  let replaced = false
  for (const line of inner) {
    if (WIDTH_LINE.test(line)) {
      if (width !== null && !replaced) {
        kept.push(`width: ${width}`)
        replaced = true
      }
      continue
    }
    kept.push(line)
  }
  if (width !== null && !replaced) {
    kept.push(`width: ${width}`)
  }
  const rest = markdown.slice(head.length)
  if (kept.every((line) => line.trim() === '')) {
    return rest.replace(/^\r?\n/, '')
  }
  return `${open}${eol}${kept.join(eol)}${eol}${close}${rest}`
}
