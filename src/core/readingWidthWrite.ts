import { isMap, isScalar, parseDocument } from 'yaml'
import type { ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'
import { isHtmlDocument } from './htmlDocument'
import { noteReadingWidth, WIDTH_KEY, WIDTH_LINE } from './readingWidth'

function isWidthScalarKey(key: unknown): boolean {
  return typeof key === 'string' && WIDTH_KEY.test(key)
}

/**
 * Returns `markdown` with the front matter `width` property set to `width`, or removed when `width`
 * is `null` (dropping the front matter fences too when no other properties remain).
 */
export function withNoteReadingWidth(markdown: string, width: ReadingWidth | null): string {
  const head = frontMatterHead(markdown)
  if (head === null && (isHtmlDocument(markdown) || /^---[ \t]*(?:\r?\n|$)/.test(markdown)))
    return markdown
  if (head === null) return width === null ? markdown : `---\nwidth: ${width}\n---\n${markdown}`
  const eol = head.includes('\r\n') ? '\r\n' : '\n'
  const lines = head.split(/\r?\n/)
  const open = lines[0] ?? '---'
  const close = lines[lines.length - 1] ?? '---'
  const inner = lines.slice(1, -1)
  const rest = markdown.slice(head.length)
  const innerYaml = inner.join('\n')

  if (innerYaml.trim() !== '') {
    const doc = parseDocument(innerYaml, { schema: 'failsafe' })
    if (doc.errors.length || doc.warnings.length) return markdown
    if (doc.contents !== null) {
      if (!isMap(doc.contents) || doc.contents.anchor || doc.contents.tag) return markdown
      // A width key may be user data (dimensions, a nested map or an anchor). Touch only
      // the single ordinary scalar already understood by the reading view.
      const entries = doc.contents.items.filter(
        (pair) => isScalar(pair.key) && isWidthScalarKey(pair.key.value),
      )
      const entry = entries[0]
      if (entries.length > 1 || (!entry && width === null)) return markdown
      if (
        entry &&
        (!isScalar(entry.value) ||
          entry.value.anchor ||
          entry.value.tag ||
          !isScalar(entry.key) ||
          entry.key.anchor ||
          entry.key.tag ||
          !noteReadingWidth(head))
      )
        return markdown
      if (!doc.contents.flow) {
        const start = doc.contents.range?.[0]
        if (
          (start && innerYaml[start - 1] !== '\n') ||
          inner.filter((line) => WIDTH_LINE.test(line)).length !== entries.length
        )
          return markdown
      } else {
        doc.contents.items = doc.contents.items.filter(
          (pair) => !(isScalar(pair.key) && isWidthScalarKey(pair.key.value)),
        )
        if (width !== null) {
          doc.set('width', width)
        }
        if (doc.contents.items.length === 0) {
          const comments = [
            doc.commentBefore,
            doc.contents.commentBefore,
            doc.contents.comment,
            doc.comment,
          ]
            .filter((c): c is string => Boolean(c))
            .flatMap((c) => c.split(/\r?\n/).map((line) => `#${line}`))
          return comments.length
            ? `${open}${eol}${comments.join(eol)}${eol}${close}${rest}`
            : rest.replace(/^\r?\n/, '')
        }
        const nextYaml = doc.toString().trimEnd().replace(/\r?\n/g, eol)
        return `${open}${eol}${nextYaml}${eol}${close}${rest}`
      }
    }
  }

  const kept: string[] = []
  let replaced = false
  for (const line of inner) {
    const field = WIDTH_LINE.exec(line)
    if (field) {
      const plain = /^(['"]?)(?:moderate|wide|full)\1([ \t]*(?:#.*)?)$/i.exec(field[1] ?? '')
      if (!plain) return markdown
      const quote = plain[1] ?? ''
      const suffix = plain[2] ?? ''
      if (width === null && suffix.trim()) kept.push(suffix.trimStart())
      if (width !== null && !replaced) {
        kept.push('width: ' + quote + width + quote + suffix)
        replaced = true
      }
    } else kept.push(line)
  }
  if (width !== null && !replaced) kept.push(`width: ${width}`)
  return kept.every((l) => !l.trim())
    ? rest.replace(/^\r?\n/, '')
    : `${open}${eol}${kept.join(eol)}${eol}${close}${rest}`
}
