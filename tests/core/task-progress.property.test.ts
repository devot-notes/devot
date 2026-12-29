import { parser } from '@lezer/markdown'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { taskProgress } from '../../src/core/tasks'

// The line-by-line rules taskProgress keeps, read the plain way: split into lines, then test each.
// Fences follow CommonMark: no backtick in a backtick fence's info string, nothing but spaces after
// a closing fence, and a fence in a quote ends with the quote.
const TASK_ITEM = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\](?=[ \t]|$)/
const QUOTE_MARKER = /^ {0,3}>[ \t]?/
const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/s
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const FRONT_MATTER_FENCE = /^---[ \t]*$/

function quoted(line: string): { depth: number; rest: string }[] {
  const levels = [{ depth: 0, rest: line }]
  for (let marker = QUOTE_MARKER.exec(line); marker; marker = QUOTE_MARKER.exec(line)) {
    line = line.slice(marker[0].length)
    levels.push({ depth: levels.length, rest: line })
  }
  return levels
}

function model(markdown: string) {
  const lines = markdown.split(/\r\n?|\n/)
  let first = 0
  if (FRONT_MATTER_FENCE.test(lines[0] ?? '')) {
    const close = lines.findIndex((l, i) => i > 0 && FRONT_MATTER_FENCE.test(l))
    if (close > 0) first = close + 1
  }
  let done = 0
  let total = 0
  let fence: { marks: string; depth: number } | undefined
  const body = lines.slice(first)
  const offsets = [0]
  for (const line of body) offsets.push(offsets.at(-1)! + line.length + 1)
  const code: { from: number; to: number }[] = []
  parser.parse(body.join('\n')).iterate({
    enter(node) {
      if (node.name === 'CodeBlock') {
        code.push({ from: node.from, to: node.to })
        return false
      }
      if (node.name === 'FencedCode') {
        let parent = node.node.parent
        while (parent && parent.name !== 'ListItem' && parent.name !== 'Blockquote')
          parent = parent.parent
        if (parent) {
          code.push({ from: node.from, to: node.to })
          return false
        }
      }
    },
  })
  for (const [i, line] of body.entries()) {
    const levels = quoted(line)
    if (fence !== undefined) {
      const inner = levels[fence.depth]
      if (inner) {
        const marks = CLOSING_FENCE.exec(inner.rest)?.[1]
        if (marks && marks[0] === fence.marks[0] && marks.length >= fence.marks.length) {
          fence = undefined
        }
        continue
      }
      fence = undefined
    }
    const innermost = levels.at(-1)!
    const open = OPENING_FENCE.exec(innermost.rest)
    if (open && (open[1]![0] === '~' || !open[2]!.includes('`'))) {
      fence = { marks: open[1]!, depth: innermost.depth }
      continue
    }
    const task = TASK_ITEM.exec(line)
    if (!task) continue
    const marker = offsets[i]! + task[0].lastIndexOf('[')
    if (code.some(({ from, to }) => from <= marker && marker < to)) continue
    total += 1
    if (task[1] !== ' ') done += 1
  }
  return { done, total }
}

const piece = fc.constantFrom(
  '- [ ] ',
  '- [x] ',
  '* [X] ',
  '12. [ ]',
  '1) [x]\t',
  '> ',
  '>',
  '  ',
  '\t',
  '```',
  '````',
  '~~~',
  '```js',
  '`',
  ' ',
  '    ',
  '> ```',
  '>>',
  '---',
  '--- ',
  '[ ]',
  '[x]',
  '-',
  'text',
  '\n',
  '\r\n',
  '\r',
  '\n\n',
  '\u2028',
  '\u2029',
  '>  - [ ]',
  '- [x]\u2028',
)

describe('taskProgress', () => {
  it.each(['-\t\t[x]', '1.     [ ] code', '> - \t[x] quoted', '-\t  [X]'])(
    'ignores code indentation after the list marker in %j',
    (line) => {
      expect(taskProgress(line)).toEqual({ done: 0, total: 0 })
    },
  )

  it('counts ordinary list padding as tasks', () => {
    expect(taskProgress('-\t[x] ok\n-    [ ] ok')).toEqual({ done: 1, total: 2 })
  })

  it('ignores tasks inside indented fenced code blocks within list items', () => {
    expect(taskProgress('- outer\n\n    ```\n    - [ ] release\n    ```')).toEqual({
      done: 0,
      total: 0,
    })
  })

  it('counts as the line-by-line rules do', () => {
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 40 }), (pieces) => {
        const markdown = pieces.join('')
        expect(taskProgress(markdown)).toEqual(model(markdown))
      }),
      { numRuns: 3000 },
    )
  })
})
