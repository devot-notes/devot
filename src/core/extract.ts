// New Note from Selection: selected text moves into a note of its own, titled after its first line (see NoteService.extract).

import type { Tree } from '@lezer/common'
import { parser as markdownParser } from '@lezer/markdown'
import { clipTitle } from './noteLimits'
import { readFence, type Fence } from './fences'
import { htmlHeadline, htmlText, isHtmlDocument } from './htmlDocument'
import { frontMatterEnd } from './frontMatterHead'
import { readableText } from './readable'

export { frontMatterEnd } from './frontMatterHead'

const CONTAINER_MARKERS =
  /^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)[ \t]*(?:\[[ xX]\](?=[ \t]|$))?))*[ \t]*/
const SYNTAX_ONLY = /^(?:(?:`{3,}|~{3,}).*|([-*_])(?:[ \t]*\1){2,}[ \t]*|=+[ \t]*)$/
const HEADING = /^#{1,6}(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/

/** Code fences, rules and setext underlines are skipped; inline Markdown stays as typed. Empty when no line has text. */
export function extractTitle(text: string): string {
  for (const line of text.slice(frontMatterEnd(text)).split(/\r\n?|\n/)) {
    const title = lineTitle(line)
    if (title !== '') return clipTitle(title)
  }
  return ''
}

/** Empty for a line of syntax only. */
function lineTitle(line: string): string {
  const rest = line.replace(CONTAINER_MARKERS, '')
  if (SYNTAX_ONLY.test(rest)) return ''
  const heading = HEADING.exec(rest)
  return (heading ? (heading[1] ?? '') : rest).trim()
}

/** The text a line shows as a title, the way `headline` reads it. Empty for a line of syntax only. */
export function lineHeadline(line: string): string {
  return readableText(lineTitle(line))
}

/** Whether a line shown as `headline` says no more than `title`; with no title, the headline is the title. */
export function repeatsTitle(line: string, title: string): boolean {
  const named = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')
  return line !== '' && (title === '' || named(line) === named(title))
}

const HEADLINE_SCAN_CHARS = 4000
export const HEADLINE_CHARS = 120

/** Shown, never stored as the title. Only the start of the body is read. Empty when it holds no text. */
export function headline(markdown: string): string {
  if (isHtmlDocument(markdown)) return [...htmlHeadline(markdown)].slice(0, HEADLINE_CHARS).join('')
  const head = markdown.slice(0, HEADLINE_SCAN_CHARS)
  for (const line of head.slice(frontMatterEnd(head)).split(/\r\n?|\n/)) {
    const text = lineHeadline(line)
    if (text !== '') return [...text].slice(0, HEADLINE_CHARS).join('')
  }
  return ''
}

const EXCERPT_SCAN_CHARS = 2000
const LIST_EXCERPT_CHARS = 200

/**
 * The first line leads the excerpt only when it says more than the title: for a
 * note with no title it is the headline, for a titled one it usually repeats the
 * title. Empty when nothing is left.
 */
export function listExcerpt(markdown: string, title: string): string {
  let text = isHtmlDocument(markdown)
    ? htmlText(markdown)
    : readableText(markdown.slice(0, EXCERPT_SCAN_CHARS))
  const first = headline(markdown)
  if (repeatsTitle(first, title) && text.startsWith(first)) text = text.slice(first.length).trim()
  return [...text].slice(0, LIST_EXCERPT_CHARS).join('')
}

// The lines that count, found by one search over the whole text rather than a test of every line:
// a line that may be a code fence (group 1) or a task item (group 2). Multiline `^` also follows
// U+2028 and U+2029, which do not end a line here, and the CR of a CRLF, so a match there is passed over.
const TASK_LINES =
  /^(?:((?: {0,3}>[ \t]?)* {0,3}(?:`{3,}|~{3,})[^\n\r]*)|[ \t]*(?:>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\](?=[ \t\r\n]|(?![\s\S])))/gm
const INDENTED_TASK = /^([ \t>]*)(?:[-*+]|\d{1,9}[.)])([ \t]+)\[[ xX]\]/gm

export function hasIndentedTask(text: string): boolean {
  if (!text.includes('\t') && !text.includes('    ')) return false
  for (const match of text.matchAll(INDENTED_TASK)) {
    // Padding after a list marker can itself start code. Let the Markdown
    // parser decide ambiguous tab stops in their container context.
    const padding = match[2]!
    if (
      / {4}|\t/.test(match[1]!) ||
      padding.length > 4 ||
      (padding.length > 1 && padding.includes('\t'))
    )
      return true
  }
  return false
}

const FOOTNOTE_LABEL = /\[\^(?:\\[[\]\\]|[^\r\n\t [\]\\]|\\(?![[\]\\])){1,999}\]:[ \t]*/y
export const footnoteParser = markdownParser.configure({
  defineNodes: [
    {
      name: 'FootnoteDefinition',
      composite(_cx, line) {
        if (line.next < 0) return true
        const base = line.baseIndent + 4
        if (line.indent < base) return false
        line.moveBaseColumn(base)
        return true
      },
    },
  ],
  parseBlock: [
    {
      name: 'FootnoteDefinition',
      before: 'LinkReference',
      endLeaf(_cx, line) {
        FOOTNOTE_LABEL.lastIndex = line.pos
        return line.next === 91 && FOOTNOTE_LABEL.test(line.text)
      },
      parse(cx, line) {
        if (line.next !== 91 || line.indent >= line.baseIndent + 4) return false
        FOOTNOTE_LABEL.lastIndex = line.pos
        if (!FOOTNOTE_LABEL.test(line.text)) return false
        cx.startComposite('FootnoteDefinition', line.pos)
        line.moveBase(FOOTNOTE_LABEL.lastIndex)
        return null
      },
    },
  ],
})

type ParseTasks = (normalized: string) => Tree

function excludedRanges(
  text: string,
  searching: boolean,
  parse?: ParseTasks,
): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = []
  const normalized = text.replace(/\r(?!\n)/g, '\n')
  const tree = parse ? parse(normalized) : footnoteParser.parse(normalized)
  tree.iterate({
    enter(node) {
      if (node.name === 'FencedCode') {
        if (!searching) {
          let parent = node.node.parent
          while (
            parent &&
            parent.name !== 'FootnoteDefinition' &&
            parent.name !== 'ListItem' &&
            parent.name !== 'Blockquote'
          )
            parent = parent.parent
          if (!parent) return false
        }
      } else if (
        node.name !== 'CodeBlock' &&
        !(
          searching &&
          (node.name === 'HTMLBlock' ||
            node.name === 'CommentBlock' ||
            node.name === 'ProcessingInstructionBlock')
        )
      )
        return
      ranges.push({ from: node.from, to: node.to })
      return false
    },
  })
  return ranges
}
// Every line, read while a quoted code block is open: any line can end its quote.
const EVERY_LINE = /^[^\n\r]*/gm

export interface TaskProgress {
  done: number
  total: number
}

/**
 * The task items in `text`, which starts at the start of a line, read with the code fence
 * `fence` open; and the fence open at its end. When the live preview has
 * already found ambiguous indentation, `parse` reuses the preceding task tree.
 */
export function tasksIn(
  text: string,
  fence?: Fence,
  visit?: (from: number, checked: boolean) => boolean,
  parse?: ParseTasks,
): TaskProgress & { fence: Fence | undefined } {
  let done = 0
  let total = 0
  const lines = new RegExp(TASK_LINES)
  const searching = !!visit
  const code =
    parse || hasIndentedTask(text) || searching ? excludedRanges(text, searching, parse) : []
  let range = 0
  const quotedCode = new RegExp(EVERY_LINE)
  let scan = fence?.depth ? quotedCode : lines
  for (let found = scan.exec(text); found; found = scan.exec(text)) {
    const before = text.charCodeAt(found.index - 1)
    const inLineBreak = before === 0x0d && text.charCodeAt(found.index) === 0x0a
    if (before === 0x2028 || before === 0x2029 || inLineBreak) {
      scan.lastIndex = found.index + 1
      continue
    }
    if (scan === quotedCode) {
      const read = readFence(found[0], fence)
      fence = read.fence
      if (!read.code) {
        lines.lastIndex = found.index
        scan = lines
      } else if (!fence?.depth) {
        lines.lastIndex = scan.lastIndex
        scan = lines
      }
      continue
    }
    const line = found[1]
    // A fence inside raw HTML is literal text, so it must not hide later tasks.
    if (range < code.length) {
      const marker =
        found.index + (line === undefined ? found[0].lastIndexOf('[') : line.search(/[`~]/))
      while (code[range] && code[range]!.to <= marker) range += 1
      if (code[range] && code[range]!.from <= marker) continue
    }
    if (line !== undefined || fence !== undefined) {
      if (line !== undefined) fence = readFence(line, fence).fence
      if (fence?.depth) {
        quotedCode.lastIndex = scan.lastIndex
        scan = quotedCode
      }
      continue
    }
    total += 1
    if (found[2] !== ' ') done += 1
    if (visit?.(lines.lastIndex, found[2] !== ' ')) break
  }
  return { done, total, fence }
}

/** Front matter and code blocks hold none. */
export function taskProgress(markdown: string): TaskProgress {
  const start = frontMatterEnd(markdown)
  const { done, total } = tasksIn(start > 0 ? markdown.slice(start) : markdown)
  return { done, total }
}
