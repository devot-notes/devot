import { EditorState, Text } from '@codemirror/state'
import { noteMarkdown } from '../../src/renderer/src/editor/markdown.ts'
import {
  context,
  inFrontMatter,
  blockAround,
  LITERAL_TEXT,
} from '../../src/renderer/src/editor/formatContext.ts'
import { noteIdOf, noteLink } from '../../src/core/links.ts'
import { parseWikiTarget, titleKey } from '../../src/core/wikiLinks.ts'
import { findMatches, expandReplacement } from '../../src/core/find.ts'

// The only external target is an immutable fixture. No URL from Markdown
// reaches a system handler, web view, file opener or production note lookup.
const target = {
  id: '01940000-0000-7000-8000-000000000002',
  title: 'Another note',
  body: 'Synthetic companion · read only',
}
export const maxSource = 256 * 1024
function eligible(text, at) {
  if (text.length > maxSource) return false
  const state = EditorState.create({
    doc: text,
    selection: { anchor: at },
    extensions: [noteMarkdown],
  })
  const cx = context(state)
  return cx && !inFrontMatter(cx, at) && !blockAround(cx, at, LITERAL_TEXT)
}
function point(buffer, offset) {
  const row = buffer.lineAt(offset)
  return { line: row.number - 1, column: offset - row.from }
}
function span(buffer, from, to) {
  return { start: point(buffer, from), end: point(buffer, to) }
}
export function commands(buffer, offset) {
  return {
    completions(text, pos) {
      if (text.length > maxSource) return []
      const at = offset(pos)
      const row = buffer.line(pos.line + 1)
      const trigger = /\[\[([^[\]\n]*)$/.exec(row.text.slice(0, pos.column))
      if (!trigger || !titleKey(target.title).includes(titleKey(trigger[1].trim()))) return []
      const from = row.from + trigger.index
      if (/[!\\]/.test(row.text[trigger.index - 1] ?? '') || !eligible(text, from)) return []
      const end = at + (text.startsWith(']]', at) ? 2 : 0)
      return [
        {
          label: target.title,
          documentation: target.body,
          insertText: noteLink(target.title, target.id),
          range: span(buffer, from, end),
        },
      ]
    },
    openLink(text, pos) {
      if (text.length > maxSource) return null
      const row = buffer.line(pos.line + 1)
      for (const m of row.text.matchAll(
        /\[\[([^[\]\n]+)\]\]|\[[^\]\n]*\]\((devot:\/\/note\/[^)\n]+)\)/g,
      )) {
        if (
          pos.column < m.index ||
          pos.column > m.index + m[0].length ||
          !eligible(text, row.from + m.index)
        )
          continue
        if (m.index && /[!\\]/.test(row.text[m.index - 1])) continue
        if (m[2]) return noteIdOf(m[2]) === target.id ? target : null
        const wiki = parseWikiTarget(m[1], false)
        return !wiki.heading && titleKey(wiki.path) === titleKey(target.title) ? target : null
      }
      return null
    },
    search(text, selection, options, template, action) {
      if (!options.query) return { message: 'Enter a query' }
      if (text.length > maxSource) return { message: 'Large document · use original QA' }
      const result = findMatches(text, options)
      if (result.invalid) return { message: 'Invalid expression' }
      if (result.capped) return { message: 'Too many matches · use original QA' }
      const { matches } = result
      if (!matches.length) return { message: 'No matches' }
      const lo = offset(selection.anchor),
        hi = offset(selection.head)
      const from = Math.min(lo, hi),
        to = Math.max(lo, hi)
      const current = matches.findIndex((m) => m.from === from && m.to === to)
      let i = matches.findIndex((m) => m.from > from || (m.from === from && m.to > to))
      if (i < 0) i = 0
      if (action === 'next' && current >= 0) i = (current + 1) % matches.length
      if (action === 'previous') {
        i = matches.findLastIndex((m) => m.from < from || (m.from === from && m.to < to))
        if (i < 0) i = matches.length - 1
      }
      if (action === 'next' || action === 'previous') {
        const m = matches[i]
        return {
          message: i + 1 + ' of ' + matches.length,
          selection: { anchor: point(buffer, m.from), head: point(buffer, m.to) },
        }
      }
      const picked = action === 'all' ? matches : [matches[current < 0 ? i : current]]
      let size = 0,
        last = 0
      const parts = [],
        edits = []
      for (const m of picked) {
        const insert = expandReplacement(template, m, text, options.regexp)
        size += insert.length
        if (size > maxSource || insert.includes('\r') || /[\uD800-\uDFFF]/u.test(insert))
          return { message: 'Unsupported replacement · use original QA' }
        // Never split a surrogate even if the legacy regex fallback accepts it.
        if ([m.from, m.to].some((n) => /[\uDC00-\uDFFF]/.test(text.charAt(n))))
          return { message: 'Unsupported match boundary' }
        parts.push(text.slice(last, m.from), insert)
        last = m.to
        edits.push({ range: span(buffer, m.from, m.to), text: insert })
      }
      parts.push(text.slice(last))
      const expected = parts.join('')
      if (expected === text) return { message: 'No changes' }
      if (expected.length > maxSource) return { message: 'Large result · use original QA' }
      if (action === 'one') {
        // Mirror editorFindTarget's post-replacement selection, including empty matches.
        const match = picked[0]
        const end = match.from + edits[0].text.length
        const next = findMatches(expected, options).matches
        const following =
          next.find(
            (m) => m.from > end || (m.from === end && (m.to > end || match.to > match.from)),
          ) ?? next[0]
        const after = buffer.replace(match.from, match.to, Text.of(edits[0].text.split('\n')))
        return {
          message: 'Replaced 1',
          edits,
          expected,
          selection: {
            anchor: point(after, following?.from ?? end),
            head: point(after, following?.to ?? end),
          },
        }
      }
      return { message: 'Replaced ' + edits.length, edits, expected }
    },
  }
}
