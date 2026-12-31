// View data only. No document conversions, edit dispatch, link actions or HTML.
// The native Editor reveals the original span when a focused selection touches it.
import { noteMarkdown } from '../../src/renderer/src/editor/markdown.ts'

export const hintLimit = 4096
// The caller supplies the earliest verified change in the old buffer. Only
// reuse across edits wholly inside one final, separated prose paragraph.
// No delimiters capable of opening a link definition, heading, list, fence,
// Setext rule or table are admitted here. Marks still go through the parser.
function prose(text) {
  return text.split('\n').every((line) => /^[*_]{0,2}\p{L}[\p{L}\p{N}\p{M} .,!?*_]*$/u.test(line))
}
// Preserve the existing parser's decision only for word changes in a
// simple, already parsed span. Neither edge can change character class.
// Markers, whitespace, escapes and link destinations remain byte-identical.
function editedWord(before, text, last, first) {
  const delta = text.length - before.length
  if (delta === 0 || first <= 0 || first > before.length || Math.abs(delta) > 160) return null
  const added = Math.max(0, delta),
    removed = Math.max(0, -delta)
  if (
    !/^[\p{L}\p{N}]+$/u.test(before.slice(first - 1, first + removed)) ||
    !/^[\p{L}\p{N}]+$/u.test(text.slice(first - 1, first + added)) ||
    before.slice(0, first) !== text.slice(0, first) ||
    before.slice(first + removed) !== text.slice(first + added)
  )
    return null

  const from = before.lastIndexOf('\n', first - 1) + 1
  const newline = before.indexOf('\n', first)
  const to = newline < 0 ? before.length : newline
  const row = before.slice(0, from).split('\n').length - 1
  const i = last.labels.findIndex(
    ({ range }) =>
      range.start.line === row &&
      range.start.column < first - from &&
      range.end.column >= first - from + removed,
  )
  if (i < 0) return null
  const active = last.labels[i]
  const { start, end } = active.range
  if (end.column - start.column + delta > 160 || !/^[\p{L}\p{M}\p{N}\p{So} ]+$/u.test(active.label))
    return null
  // A bare heading, link or inline mark on its own line, or an emphasis
  // mark in plain prose. Reject ambiguous contexts and reparse as usual.
  if ((start.column !== 0 || end.column !== to - from) && !prose(before.slice(from, to)))
    return null
  const offset = before.slice(from + start.column, from + end.column).indexOf(active.label)
  const labelStart = from + start.column + offset
  if (offset < 0 || first <= labelStart || first + removed > labelStart + active.label.length)
    return null
  const label = text.slice(labelStart, labelStart + active.label.length + delta)
  const labels = last.labels.slice()
  const shift = (pos) => ({ line: row, column: pos.column + delta })
  labels[i] = { ...active, label, range: { start, end: shift(end) } }
  for (let j = i + 1; j < labels.length && labels[j].range.start.line === row; j++) {
    const d = labels[j]
    labels[j] = { ...d, range: { start: shift(d.range.start), end: shift(d.range.end) } }
  }
  const tail =
    last.tail && last.tail.from > first ? { ...last.tail, from: last.tail.from + delta } : last.tail
  return { labels, tail }
}
export function projectHints(text, last = null, first = -1, before) {
  if (text.length > hintLimit || text.includes('\r')) return null
  if (last && before) {
    const changed = editedWord(before, text, last, first)
    if (changed) return changed
  }
  const previous = last?.tail
  if (previous && first >= previous.from) {
    const suffix = text.slice(previous.from)
    if (prose(suffix)) {
      if (previous.count === last.labels.length && !/[*_]/.test(suffix)) return last
      return parse(suffix, last.labels.slice(0, previous.count), previous.from, previous.line)
    }
  }
  return parse(text, [], 0, 0)
}
function parse(text, labels, base, lineBase) {
  let line = lineBase,
    start = 0,
    scan = 0
  function add(node, label, style) {
    if (
      !label.trim() ||
      node.to - node.from > 160 ||
      /[\r\n\t]/.test(text.slice(node.from, node.to))
    )
      return
    for (let i = scan; i < node.from; i++)
      if (text.charCodeAt(i) === 10) {
        line++
        start = i + 1
      }
    // Skip to the end of this match without changing the line's origin.
    scan = node.to
    labels.push({
      range: { start: { line, column: node.from - start }, end: { line, column: node.to - start } },
      label,
      labelClass: 'text-foreground ' + style,
    })
  }
  try {
    // Only inline top-level children of an ordinary paragraph and bare ATX
    // headings qualify. Positions on both sides are UTF-16 code units.
    const root = noteMarkdown.language.parser.parse(text).topNode
    for (let block = root.firstChild; block; block = block.nextSibling) {
      if (/^ATXHeading[1-6]$/.test(block.name)) {
        const open = block.firstChild
        if (
          open?.name === 'HeaderMark' &&
          !open.nextSibling &&
          open.from === block.from &&
          text[open.to] === ' ' &&
          (block.from === 0 || text[block.from - 1] === '\n') &&
          (block.to === text.length || text[block.to] === '\n')
        ) {
          add(block, text.slice(open.to + 1, block.to), 'font-bold')
        }
      }
      // Never walk into tables, lists, fences, front matter, inline HTML,
      // nested marks or link titles. Anything uncertain stays editable source.
      if (labels.length > 80) return null
      if (block.name !== 'Paragraph') continue
      if (/\[\[|<|\]\]/.test(text.slice(block.from, block.to))) continue
      for (let n = block.firstChild; n; n = n.nextSibling) {
        const a = n.firstChild,
          b = n.lastChild
        if (!a || !b || a === b || a.from !== n.from || b.to !== n.to) continue
        if (n.name === 'Link') {
          const link = text
            .slice(n.from, n.to)
            .match(/^\[([^[\]\\\n]+)\]\(https?:\/\/[^()\s\\]+\)$/)
          if (
            link &&
            n.getChildren('LinkMark').length === 4 &&
            n.getChild('URL') &&
            n.to - n.from <= 160
          ) {
            let plain = true
            for (let mark = a; mark; mark = mark.nextSibling)
              if (!['LinkMark', 'URL'].includes(mark.name)) plain = false
            if (plain) add(n, link[1], 'underline')
          }
        } else if (a.nextSibling?.from === b.from) {
          const style =
            n.name === 'StrongEmphasis'
              ? 'font-bold'
              : n.name === 'Emphasis'
                ? 'italic'
                : n.name === 'InlineCode'
                  ? 'font-mono bg-muted'
                  : ''
          if (style) add(n, text.slice(a.to, b.from), style)
        }
        if (labels.length > 80) return null
      }
    }
    const end = root.lastChild
    let tail = null
    if (
      end?.name === 'Paragraph' &&
      end.to === text.length &&
      (end.from === 0 || text.slice(end.from - 2, end.from) === '\n\n') &&
      prose(text.slice(end.from))
    ) {
      const firstLine = lineBase + text.slice(0, end.from).split('\n').length - 1
      let count = labels.length
      while (count > 0 && labels[count - 1].range.start.line >= firstLine) count--
      tail = { from: base + end.from, line: firstLine, count }
    }
    return { labels, tail }
  } catch {
    return null
  }
}
