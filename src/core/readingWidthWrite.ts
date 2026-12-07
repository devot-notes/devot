import { isMap, isScalar, parseDocument } from 'yaml'
import type { ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'
import { WIDTH_KEY, WIDTH_LINE } from './readingWidth'

function isWidthScalarKey(key: unknown): boolean {
  return typeof key === 'string' && WIDTH_KEY.test(key)
}

/**
 * Returns `markdown` with the front matter `width` property set to `width`, or removed when `width`
 * is `null` (dropping the front matter fences too when no other properties remain).
 */
export function withNoteReadingWidth(markdown: string, width: ReadingWidth | null): string {
  const head = frontMatterHead(markdown)
  if (head === null) return width === null ? markdown : `---\nwidth: ${width}\n---\n${markdown}`
  const eol = head.includes('\r\n') ? '\r\n' : '\n'
  const lines = head.split(/\r?\n/)
  const open = lines[0] ?? '---'
  const close = lines[lines.length - 1] ?? '---'
  const inner = lines.slice(1, -1)
  const rest = markdown.slice(head.length)
  const innerYaml = inner.join('\n')

  if (innerYaml.trim() !== '') {
    const doc = parseDocument(innerYaml, { schema: 'failsafe', uniqueKeys: false })
    if (doc.errors.length > 0) return markdown
    if (doc.contents !== null) {
      if (!isMap(doc.contents)) return markdown
      if (doc.contents.flow || doc.contents.tag) {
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
    if (WIDTH_LINE.test(line)) {
      if (width !== null && !replaced) {
        kept.push(`width: ${width}`)
        replaced = true
      }
    } else kept.push(line)
  }
  if (width !== null && !replaced) kept.push(`width: ${width}`)
  return kept.every((l) => !l.trim())
    ? rest.replace(/^\r?\n/, '')
    : `${open}${eol}${kept.join(eol)}${eol}${close}${rest}`
}
