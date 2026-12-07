import { READING_WIDTHS, type ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'

export const WIDTH_LINE = /^(?:width|reading[-_]width|readingWidth)\s*:\s*(.*)$/i
export const WIDTH_KEY = /^(?:width|reading[-_]width|readingwidth)$/i

export const unquoteYamlKey = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, '$2')

function parseValue(raw: string): ReadingWidth | undefined {
  const v = unquoteYamlKey(raw.replace(/\s+#.*$/, '')).toLowerCase()
  return (READING_WIDTHS as readonly string[]).includes(v) ? (v as ReadingWidth) : undefined
}

function splitTop(input: string, sep: ',' | ':'): string[] | null {
  const out: string[] = []
  let start = 0
  let quote = ''
  let depth = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (quote) {
      if (quote === '"' && ch === '\\') i++
      else if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      if (!depth--) return null
    } else if (!depth && ch === sep) {
      out.push(input.slice(start, i))
      start = i + 1
      if (sep === ':') return [...out, input.slice(start)]
    }
  }
  return quote || depth ? null : [...out, input.slice(start)]
}

export function parseFlowFrontMatter(lines: readonly string[]) {
  const first = lines.findIndex((l) => {
    const t = l.trim()
    return t !== '' && !t.startsWith('#')
  })
  if (first < 0 || !lines[first]!.trim().startsWith('{')) return null
  let last = lines.length - 1
  while (last > first && (!lines[last]!.trim() || lines[last]!.trim().startsWith('#'))) last--
  const body = lines
    .slice(first, last + 1)
    .join('\n')
    .replace(/\s+#[^\n]*$/, '')
    .trim()
  if (!body.endsWith('}')) return null
  const inner = body.slice(1, -1).trim()
  const entries: Array<[string, string, string]> = []
  if (inner) {
    const raw = splitTop(inner, ',')
    if (!raw) return null
    for (const item of raw) {
      const t = item.trim()
      if (!t) continue
      const pair = splitTop(t, ':')
      if (!pair || pair.length < 2 || !pair[0]!.trim()) continue
      entries.push([pair[0]!.trim(), pair[1]!.trim(), t])
    }
  }
  return { leading: lines.slice(0, first), trailing: lines.slice(last + 1), entries }
}

/** The per-note reading width set in front matter, or `undefined` when the note follows the global setting. */
export function noteReadingWidth(markdown: string): ReadingWidth | undefined {
  const head = frontMatterHead(markdown)
  if (head === null) return undefined
  const lines = head.split(/\r?\n/).slice(1, -1)
  const flow = parseFlowFrontMatter(lines)
  let found: ReadingWidth | undefined
  if (flow) {
    for (const [k, v] of flow.entries) if (WIDTH_KEY.test(unquoteYamlKey(k))) found = parseValue(v)
    return found
  }
  for (const line of lines) {
    const match = WIDTH_LINE.exec(line)
    if (match) found = parseValue(match[1] ?? '')
  }
  return found
}
