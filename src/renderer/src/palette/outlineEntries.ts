import type { PaletteEntry } from './results'

// Linear: an end-anchored whitespace run in the old pattern backtracked quadratically on a heading
// with a long trailing run, freezing the window when the palette read its outline.
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/

/** A heading's text: trailing whitespace, and a closing #-sequence that whitespace sets off, trimmed. */
function headingText(raw: string): string {
  const trimmed = raw.trim()
  const closing = /[ \t]#+$/.exec(trimmed)
  return (closing ? trimmed.slice(0, closing.index) : trimmed).trim()
}
const TASK = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\][ \t]+(.*\S)\s*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const POSSIBLE_UNDERLINE = /[=-][ \t]*$/
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const OPEN_FENCE = /^ {0,3}(\x60{3,}(?=[^\x60]*$)|~{3,}|[$]{2,}(?=[^$]*$))/
const CLOSE_FENCE = /^ {0,3}(\x60{3,}|~{3,}|[$]{2,})[ \t]*$/
const QUOTE = /^ {0,3}>[ \t]?/
const LIST = /^( {0,3})([-+*]|\d{1,9}[.)])(?=[ \t]|$)([ \t]*)/
const FOOTNOTE = /^ {0,3}\[\^(?:\\.|[^\s[\]\\])+\]:[ \t]*/
const REFERENCE = /^ {0,3}\[(?:\\.|[^[\]\\])+\]:[ \t]*\S/
const ATX_BLOCK = /^ {0,3}#{1,6}(?:[ \t]|$)/

function removeIndent(line: string, width: number): string | undefined {
  let at = 0
  let column = 0
  while (column < width) {
    if (line[at] === ' ') column++
    else if (line[at] === '\t') column += 4 - (column % 4)
    else return at === line.length ? '' : undefined
    at++
  }
  return ' '.repeat(column - width) + line.slice(at)
}

function tableCells(line: string): string[] {
  const cells = []
  let start = 0
  for (let at = 0; at < line.length; at++) {
    if (line[at] === '\\') at++
    else if (line[at] === '|') {
      if (start > 0 || line.slice(0, at).trim()) cells.push(line.slice(start, at).trim())
      start = at + 1
    }
  }
  const last = line.slice(start).trim()
  if (last) cells.push(last)
  return cells
}

function setextHeadings(lines: string[], first: number) {
  const headings = new Map<number, { level: number; text: string }>()
  // A Setext underline can follow quote or list markers but always ends in "=" or "-".
  // Common notes use only "#": skip paragraph, container and table tracking for those.
  let candidate = first
  while (candidate < lines.length && !POSSIBLE_UNDERLINE.test(lines[candidate]!)) candidate++
  if (candidate === lines.length) return headings
  const containers: ('quote' | number)[] = []
  let paragraph: string[] = []
  let start = first
  let fence: string | undefined
  let table = false
  let comment = false
  const endBlock = () => {
    paragraph = []
    fence = undefined
    table = false
    comment = false
  }

  for (let at = first; at < lines.length; at++) {
    let line = lines[at] ?? ''
    let depth = 0
    for (const container of containers) {
      const rest = container === 'quote' ? line.replace(QUOTE, '') : removeIndent(line, container)
      if (rest === undefined || (container === 'quote' && rest === line)) break
      line = rest
      depth++
    }

    const marker = LIST.exec(line)
    const interrupts =
      THEMATIC_BREAK.test(line) ||
      QUOTE.test(line) ||
      ATX_BLOCK.test(line) ||
      OPEN_FENCE.test(line) ||
      /^ {0,3}<!--/.test(line) ||
      FOOTNOTE.test(line) ||
      (marker && /^[-+*]|^1[.)]$/.test(marker[2] ?? '') && line.length > marker[0].length)

    if (depth < containers.length) {
      // Paragraph text may continue without its container prefix, but its underline may not.
      if (paragraph.length && line.trim() && !interrupts) {
        paragraph.push(line.trim())
        continue
      }
      containers.length = depth
      endBlock()
    }
    if (fence) {
      const close = CLOSE_FENCE.exec(line)?.[1]
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = undefined
      continue
    }
    if (comment) {
      if (line.includes('-->')) comment = false
      continue
    }

    if (table) {
      const indented = removeIndent(line, 4) !== undefined && Boolean(line.trim())
      if (line.trim() && !interrupts && !marker && !indented) continue
      table = false
    }

    while (!THEMATIC_BREAK.test(line)) {
      const quote = QUOTE.exec(line)?.[0]
      const footnote = FOOTNOTE.exec(line)?.[0]
      const list = !footnote && LIST.exec(line)
      if (quote) {
        containers.push('quote')
        line = line.slice(quote.length)
      } else if (footnote) {
        containers.push(4)
        line = line.slice(footnote.length)
      } else if (
        list &&
        (!paragraph.length ||
          (/^[-+*]|^1[.)]$/.test(list[2] ?? '') &&
            line.length > list[0].length &&
            !SETEXT_UNDERLINE.test(line)))
      ) {
        const prefix = (list[1]?.length ?? 0) + (list[2]?.length ?? 0)
        const padding = list[3] ?? ''
        const width = padding.startsWith('\t') ? 4 - (prefix % 4) : padding.length
        const indent = width > 4 ? 1 : Math.max(1, width)
        containers.push(prefix + indent)
        line = width > 4 ? line.slice(prefix + 1) : line.slice(list[0].length)
      } else break
      endBlock()
    }

    const underline = SETEXT_UNDERLINE.exec(line)?.[1]
    if (underline && paragraph.length) {
      headings.set(start, { level: underline[0] === '=' ? 1 : 2, text: paragraph.join(' ') })
      endBlock()
      continue
    }
    const text = line.trim()
    const indented = text !== '' && removeIndent(line, 4) !== undefined
    const open = OPEN_FENCE.exec(line)?.[1]
    if (open || !text || THEMATIC_BREAK.test(line) || ATX_BLOCK.test(line)) {
      endBlock()
      fence = open
    } else if (/^ {0,3}<!--/.test(line)) {
      endBlock()
      comment = !line.includes('-->')
    } else if (paragraph.length) {
      if (!indented && /[:|]/.test(line)) {
        const delimiter = tableCells(line)
        const header = paragraph[paragraph.length - 1] ?? ''
        if (
          delimiter.length &&
          delimiter.every((cell) => /^:?-+:?$/.test(cell)) &&
          delimiter.length === tableCells(header).length
        ) {
          endBlock()
          table = true
          continue
        }
      }
      paragraph.push(text)
    } else if (!indented && !REFERENCE.test(line)) {
      start = at
      paragraph.push(text)
    }
  }
  return headings
}

/**
 * The outline of a note's Markdown: its headings and task items in document
 * order. A heading's depth is its level less one; a task sits one deeper than
 * the heading above it (plus a step for each two spaces it is indented).
 * Front matter and code blocks are skipped.
 */
export function outlineEntries(markdown: string, { headingsOnly = false } = {}): PaletteEntry[] {
  const lines = markdown.split(/\r?\n/)
  const out: PaletteEntry[] = []
  let at = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line))
    if (end > 0) at = end + 1
  }
  const setext = setextHeadings(lines, at)
  let fence: string | null = null
  let level = 0
  for (; at < lines.length; at += 1) {
    const line = lines[at] ?? ''
    const underlined = setext.get(at)
    const mark = FENCE.exec(line)?.[1]
    if (mark !== undefined && !underlined) {
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
      continue
    }
    if (fence !== null && !underlined) continue
    const heading = underlined ? null : HEADING.exec(line)
    if (underlined || heading) {
      level = underlined?.level ?? (heading?.[1] ?? '#').length
      const text = underlined?.text ?? headingText(heading?.[2] ?? '')
      if (text === '') continue
      out.push({
        kind: 'outline',
        id: `line:${at + 1}`,
        label: text,
        line: at + 1,
        level,
        depth: level - 1,
      })
      continue
    }
    if (headingsOnly) continue
    const task = TASK.exec(line)
    if (task) {
      const indent = (task[1] ?? '').replace(/\t/g, '  ').length
      out.push({
        kind: 'outline',
        id: `line:${at + 1}`,
        label: (task[3] ?? '').trim(),
        line: at + 1,
        level: 0,
        depth: level + Math.floor(indent / 2),
        done: task[2] !== ' ',
      })
    }
  }
  return out
}
