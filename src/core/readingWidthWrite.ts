import type { ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'
import { parseFlowFrontMatter, unquoteYamlKey, WIDTH_KEY, WIDTH_LINE } from './readingWidth'

const MAP_KEY = /^(?:[A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:/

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

  const flow = parseFlowFrontMatter(inner)
  if (flow) {
    const next = flow.entries.filter(([k]) => !WIDTH_KEY.test(unquoteYamlKey(k))).map((e) => e[2])
    if (width !== null) next.push(`width: ${width}`)
    const comments = [...flow.leading, ...flow.trailing].filter((l) => l.trim())
    if (!next.length) {
      return comments.length
        ? `${open}${eol}${comments.join(eol)}${eol}${close}${rest}`
        : rest.replace(/^\r?\n/, '')
    }
    const out = [...flow.leading, `{ ${next.join(', ')} }`, ...flow.trailing]
    return `${open}${eol}${out.join(eol)}${eol}${close}${rest}`
  }

  if (
    inner.some((l) => l.trim() && !l.trim().startsWith('#') && !/^\s/.test(l) && !MAP_KEY.test(l))
  )
    return markdown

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
