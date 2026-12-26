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
