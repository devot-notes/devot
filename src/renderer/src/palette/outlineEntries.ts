import { parser, Table } from '@lezer/markdown'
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
const SETEXT_UNDERLINE = /(?:^|\n)[ \t>]*(?:=+|-+)[ \t]*(?:\r?\n|$)/
const MATH_OPEN = /^([$]{2,})[^$]*$/
const MATH_CLOSE = /^([$]{2,})[ \t]*$/
const bodyParser = parser.configure([
  Table,
  {
    defineNodes: [{ name: 'DisplayMath', block: true }],
    parseBlock: [
      {
        name: 'DisplayMath',
        endLeaf: (_cx, line) => MATH_OPEN.test(line.text.slice(line.pos)),
        parse(cx, line) {
          const open = MATH_OPEN.exec(line.text.slice(line.pos))?.[1]
          if (!open) return false
          const from = cx.lineStart + line.pos
          // Like fenced code, a math block cannot continue past its enclosing list or quote.
          const contextLine = line as typeof line & { depth: number }
          while (cx.nextLine() && contextLine.depth >= cx.depth) {
            const close = MATH_CLOSE.exec(line.text.slice(line.pos))?.[1]
            if (line.indent - line.baseIndent < 4 && close && close.length >= open.length) {
              cx.nextLine()
              break
            }
          }
          cx.addElement(cx.elt('DisplayMath', from, cx.prevLineEnd()))
          return true
        },
      },
    ],
  },
])

function setextHeadings(lines: string[], first: number) {
  const headings = new Map<number, { level: number; text: string }>()
  const body = lines.slice(first).join('\n')
  if (!SETEXT_UNDERLINE.test(body)) return headings
  let line = first
  let offset = 0
  let quotes = 0
  const advanceTo = (pos: number) => {
    while (line < lines.length && offset + (lines[line]?.length ?? 0) < pos) {
      offset += (lines[line]?.length ?? 0) + 1
      line++
    }
  }
  bodyParser.parse(body).iterate({
    enter(node) {
      if (node.name === 'Blockquote') quotes++
      const level = node.name === 'SetextHeading1' ? 1 : node.name === 'SetextHeading2' ? 2 : 0
      if (!level) return
      advanceTo(node.from)
      const start = line
      const column = node.from - offset
      advanceTo(node.to)
      const parts = lines.slice(start, line).map((text, i) => {
        if (i === 0) return text.slice(column).trim()
        for (let depth = 0; depth < quotes; depth++) text = text.replace(/^[ \t]*>[ \t]?/, '')
        return text.trim()
      })
      const [header, delimiter] = parts
      // Lezer can prioritize a final Setext underline over an already recognized table.
      if (
        header?.includes('|') &&
        delimiter &&
        bodyParser.parse(`${header}\n${delimiter}`).topNode.firstChild?.name === 'Table'
      )
        return false
      headings.set(start, { level, text: parts.join(' ') })
      return false
    },
    leave(node) {
      if (node.name === 'Blockquote') quotes--
    },
  })
  return headings
}

/**
 * The outline of a note's Markdown: its headings and task items in document
 * order. A heading's depth is its level less one; a task sits one deeper than
 * the heading above it (plus a step for each two spaces it is indented).
 * Front matter and code blocks are skipped.
 */
export function outlineEntries(markdown: string): PaletteEntry[] {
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
