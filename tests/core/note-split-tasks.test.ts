import { describe, expect, it, vi } from 'vitest'
import * as extract from '../../src/core/extract'
import { taskProgress } from '../../src/core/extract'
import { createBlockSplitter } from '../../src/core/preview/blocks'
import { createSplitFacts } from '../../src/core/preview/live'
import { randomChange, randomLines, seeded } from '../support/random-notes'

const TASKS = [
  '- [ ] open',
  '- [x] done',
  '  * [X] nested',
  '    - [x] code or nested',
  '\t- [ ] code or nested',
  '> - [ ] quoted',
  '```',
  '~~~~',
  '---',
  '--- ',
  'title: x',
  '$$',
]

describe("a note's task progress and line count read from its pieces", () => {
  it('checks indentation only in changed pieces and falls back when nested tasks appear', () => {
    const facts = createSplitFacts(createBlockSplitter(40))
    const prefix = 'Unchanged paragraph with    spaces and a task.\n- [x] checked\n\n'.repeat(80)
    const text = prefix + 'Last paragraph\n- [ ] open'
    facts(text)
    const check = vi.spyOn(extract, 'hasIndentedTask')
    try {
      expect(facts(text + '!').tasks).toEqual({ done: 80, total: 81 })
      expect(check).toHaveBeenCalled()
      expect(check.mock.calls.every(([part]) => part.length < prefix.length)).toBe(true)
      const nested = text + '\n    - [x] nested'
      expect(facts(nested).tasks).toEqual(taskProgress(nested))
      expect(facts(text).tasks).toEqual(taskProgress(text))
    } finally {
      check.mockRestore()
    }
  })

  it('match reading the whole note, over random edits', () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const next = seeded(seed)
      const facts = createSplitFacts(createBlockSplitter(40))
      const line = () => TASKS[Math.floor(next() * TASKS.length)]!
      let doc = Array.from({ length: 60 }, () =>
        next() < 0.5 ? line() : randomLines(next, 1),
      ).join('\n')
      for (let edit = 0; edit < 25; edit += 1) {
        const { from, to, insert } = randomChange(next, doc)
        doc = doc.slice(0, from) + (next() < 0.3 ? `\n${line()}\n` : insert) + doc.slice(to)
        expect(facts(doc), `seed ${seed}, edit ${edit}`).toEqual({
          tasks: taskProgress(doc),
          lines: doc.split('\n').length,
        })
      }
    }
  })
})

it('reuses the unchanged syntax on either side of a nested task edit, then releases it after typing stops', () => {
  const section = (i: number) =>
    `Heading ${i}\n\n- Parent ${i}\n    - [ ] nested ${i}\n\n    continuation\n\n`
  const note = Array.from({ length: 80 }, (_, i) => section(i)).join('')
  const facts = createSplitFacts(createBlockSplitter(400, { localEdits: true }))
  vi.useFakeTimers()
  const parser = vi.spyOn(extract.footnoteParser, 'parse')
  try {
    expect(facts(note).tasks).toEqual({ done: 0, total: 80 })
    const changed = note.replace('[ ] nested 40', '[x] nested 40')
    expect(facts(changed).tasks).toEqual({ done: 1, total: 80 })
    expect(parser.mock.calls).toHaveLength(2)
    expect(parser.mock.calls[1]![1]).toHaveLength(2)
    vi.advanceTimersByTime(2000)
    expect(facts(note).tasks).toEqual({ done: 0, total: 80 })
    expect(parser.mock.calls.at(-1)![1]?.length ?? 0).toBe(0)
    facts('Plain and simple.')
    expect(vi.getTimerCount()).toBe(0)
    expect(facts(note).tasks).toEqual({ done: 0, total: 80 })
    expect(parser.mock.calls.at(-1)![1]?.length ?? 0).toBe(0)
  } finally {
    parser.mockRestore()
    vi.useRealTimers()
  }
})

it('matches a full task read through distant edits to enclosing Markdown, lone CR and front matter', () => {
  const lines = [
    ...TASKS,
    '[^n]: Footnote',
    '    - [ ] note',
    '    ```',
    '> ```',
    '>     - [x] quoted',
    '<div>',
    '</div>',
    '<!--',
    '-->',
    '1. [ ] one',
    '\r- [x] cr',
  ]
  for (let seed = 1; seed <= 25; seed++) {
    const next = seeded(seed)
    const pieces = createSplitFacts(createBlockSplitter(320, { localEdits: true }))
    const line = () => lines[Math.floor(next() * lines.length)]!
    const list = Array.from(
      { length: 18 },
      (_, i) => `## Section ${i}\n\n- Item\n    - [ ] inner\n\n${line()}\n${line()}\n`,
    )
    for (let edit = 0; edit < 18; edit++) {
      list[Math.floor(next() * list.length)] = [line(), line(), line()].join('\n')
      const header = edit % 6 === 0 ? '---\r\ntitle: Note\r\n---\r\n\r\n' : ''
      const text = header + list.join('\n')
      expect(pieces(text).tasks, `seed ${seed}, edit ${edit}`).toEqual(taskProgress(text))
    }
  }
})
