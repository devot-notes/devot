import { READING_WIDTHS, type ReadingWidth } from './editorSettings'
import { frontMatterHead } from './frontMatterHead'

export const WIDTH_LINE = /^(?:width|reading[-_]width|readingWidth)\s*:\s*(.*)$/i
export const WIDTH_KEY = /^(?:width|reading[-_]width|readingwidth)$/i

const unquote = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, '$2')

function parseValue(raw: string): ReadingWidth | undefined {
  const v = unquote(raw.replace(/\s+#.*$/, '')).toLowerCase()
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

function readFlow(lines: readonly string[]): ReadingWidth | undefined | null {
  const first = lines.findIndex((l) => l.trim() && !l.trim().startsWith('#'))
  if (first < 0 || !lines[first]!.trim().startsWith('{')) return null
  const body = lines.slice(first).join('\n').trim()
  let quote = ''
  let depth = 0
  let close = -1
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (quote) {
      if (quote === '"' && ch === '\\') i++
      else if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '{') depth++
    else if (ch === '}' && !--depth) {
      close = i
      break
    }
  }
  if (close < 0) return null
  const after = body.slice(close + 1).trim()
  if (after && !after.startsWith('#')) return null
  const raw = splitTop(body.slice(1, close).trim(), ',')
  if (!raw) return null
  let found: ReadingWidth | undefined
  for (const item of raw) {
    const pair = splitTop(item.trim(), ':')
    if (pair && pair.length >= 2 && WIDTH_KEY.test(unquote(pair[0]!))) found = parseValue(pair[1]!)
  }
  return found
}

/** The per-note reading width set in front matter, or `undefined` when the note follows the global setting. */
export function noteReadingWidth(markdown: string): ReadingWidth | undefined {
  const head = frontMatterHead(markdown)
  if (head === null) return undefined
  const lines = head.split(/\r?\n/).slice(1, -1)
  const flow = readFlow(lines)
  if (flow !== null) return flow
  let found: ReadingWidth | undefined
  for (const line of lines) {
    const match = WIDTH_LINE.exec(line)
    if (match) found = parseValue(match[1] ?? '')
  }
  return found
}
