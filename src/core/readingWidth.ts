// Per-note reading width override from YAML front matter (`width`, `reading-width`, or `readingWidth`).
import { isMap, isScalar, parseDocument } from 'yaml'
import { READING_WIDTHS, type ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'

const WIDTH_LINE = /^(?:width|reading-width|readingWidth)[ \t]*:[ \t]*(.*)$/i
const WIDTH_KEYS = new Set(['width', 'reading-width', 'readingwidth'])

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

function isWidthKey(key: unknown): boolean {
  return typeof key === 'string' && WIDTH_KEYS.has(key.toLowerCase())
}

function firstContentLine(lines: readonly string[]): string {
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    return trimmed
  }
  return ''
}

/** The per-note reading width set in front matter, or `undefined` when the note follows the global setting. */
export function noteReadingWidth(markdown: string): ReadingWidth | undefined {
  const head = frontMatterHead(markdown)
  if (head === null) return undefined
  const lines = head.split(/\r?\n/).slice(1, -1)
  if (firstContentLine(lines).startsWith('{')) {
    const doc = parseDocument(lines.join('\n'), { schema: 'core', uniqueKeys: false })
    if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined
    let found: ReadingWidth | undefined
    for (const pair of doc.contents.items) {
      if (isScalar(pair.key) && isWidthKey(pair.key.value) && isScalar(pair.value)) {
        found = parseWidthValue(String(pair.value.value ?? ''))
      }
    }
    return found
  }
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
  const rest = markdown.slice(head.length)
  const innerYaml = inner.join('\n')

  if (innerYaml.trim() !== '') {
    const doc = parseDocument(innerYaml, { schema: 'core', uniqueKeys: false })
    if (doc.errors.length > 0) return markdown
    if (doc.contents !== null) {
      if (!isMap(doc.contents)) return markdown
      if (doc.contents.flow) {
        doc.contents.items = doc.contents.items.filter(
          (pair) => !(isScalar(pair.key) && isWidthKey(pair.key.value)),
        )
        if (width !== null) {
          doc.set('width', width)
        }
        if (doc.contents.items.length === 0) {
          const hasComments = Boolean(
            doc.commentBefore || doc.comment || doc.contents.commentBefore || doc.contents.comment,
          )
          if (!hasComments) {
            return rest.replace(/^\r?\n/, '')
          }
          const preservedComments = [
            doc.commentBefore,
            doc.contents.commentBefore,
            doc.contents.comment,
            doc.comment,
          ]
            .filter((c): c is string => Boolean(c))
            .flatMap((c) => c.split(/\r?\n/).map((line) => `#${line}`))
          return `${open}${eol}${preservedComments.join(eol)}${eol}${close}${rest}`
        }
        const nextYaml = doc.toString().trimEnd().replace(/\r?\n/g, eol)
        return `${open}${eol}${nextYaml}${eol}${close}${rest}`
      }
    }
  }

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
  if (kept.every((line) => line.trim() === '')) {
    return rest.replace(/^\r?\n/, '')
  }
  return `${open}${eol}${kept.join(eol)}${eol}${close}${rest}`
}
