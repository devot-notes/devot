import { isMap, isScalar, parseDocument } from 'yaml'
import { frontMatterBoundary } from './frontMatterHead'
import { isHtmlDocument } from './htmlDocument'
import { GOAL_HEAD_CHARS, MAX_WORD_GOAL, wordGoal } from './wordGoal'

/**
 * A guarded prefix edit for a single, plain word-goal key. Keep all other bytes as written,
 * including comments. Unsupported keys and invalid headers are left for the Markdown editor.
 * Load only on save: typing never needs the YAML parser.
 */
export function wordGoalChange(
  markdown: string,
  goal: number | null,
): { expected: string; replacement: string } | null {
  if (goal !== null && (!Number.isInteger(goal) || goal <= 0 || goal > MAX_WORD_GOAL)) return null
  if (isHtmlDocument(markdown)) return null
  const bounds = frontMatterBoundary(markdown)
  const eol = markdown.slice(0, GOAL_HEAD_CHARS).includes('\r\n') ? '\r\n' : '\n'
  if (!bounds) {
    if (goal === null || /^---[ \t]*(?:\r?\n|$)/.test(markdown)) return null
    return { expected: '', replacement: ['---', 'word-goal: ' + goal, '---', ''].join(eol) }
  }
  if (bounds.end > GOAL_HEAD_CHARS) return null
  const expected = markdown.slice(0, bounds.bodyStart)
  const start = expected.indexOf('\n') + 1
  const end = expected.lastIndexOf('\n', bounds.end - 1) + 1
  if (!start || end < start) return null
  const inner = expected.slice(start, end)
  const doc = parseDocument(inner, { schema: 'failsafe' })
  const map = doc.contents
  if (doc.errors.length || doc.warnings.length || (map && (!isMap(map) || map.flow || map.tag)))
    return null
  const field = map?.get('word-goal', true)
  let next: string
  if (field === undefined) {
    if (goal === null) return null
    // Indented maps cannot safely take an unindented top-level key.
    if (map?.range?.[0] && inner[map.range[0] - 1] !== '\n') return null
    next = 'word-goal: ' + goal + eol + inner
  } else {
    if (
      !isScalar(field) ||
      !field.range ||
      field.anchor ||
      field.tag ||
      wordGoal(expected) === null
    )
      return null
    const [from, to] = field.range
    const line = inner.lastIndexOf('\n', from - 1) + 1
    if (!/^word-goal:[ \t]+$/.test(inner.slice(line, from))) return null
    const quote = /^(['"]?)[ \t]*[\d,_]+[ \t]*\1$/.exec(inner.slice(from, to))?.[1]
    if (quote === undefined) return null
    if (goal === null) {
      // Keep an inline comment on its own line when removing the key.
      const after = inner.slice(to).replace(/^[ \t]*(?:\r?\n)?/, '')
      next = inner.slice(0, line) + after
    } else {
      next = inner.slice(0, from) + quote + goal + quote + inner.slice(to)
    }
  }
  const replacement = next.trim() ? expected.slice(0, start) + next + expected.slice(end) : ''
  if (wordGoal(replacement.slice(0, GOAL_HEAD_CHARS)) !== goal) return null
  return { expected, replacement }
}
