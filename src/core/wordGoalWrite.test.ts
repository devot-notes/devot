import { describe, expect, it } from 'vitest'
import { MAX_WORD_GOAL, wordGoal } from './wordGoal'
import { wordGoalChange } from './wordGoalWrite'

function apply(markdown: string, goal: number | null) {
  const change = wordGoalChange(markdown, goal)
  if (!change) throw new Error('Expected a goal change')
  expect(markdown.startsWith(change.expected)).toBe(true)
  const next = change.replacement + markdown.slice(change.expected.length)
  expect(wordGoal(next)).toBe(goal)
  return next
}

describe('editing the word goal', () => {
  it('adds and removes just the prefix, even for an empty note or a very long body', () => {
    for (const body of ['', 'hello', 'one\r\ntwo', '# text\n'.repeat(100_000)]) {
      const eol = body.includes('\r\n') ? '\r\n' : '\n'
      const prefix = ['---', 'word-goal: 100', '---', ''].join(eol)
      expect(wordGoalChange(body, 100)).toEqual({ expected: '', replacement: prefix })
      expect(apply(prefix + body, null)).toBe(body)
    }
  })

  it('preserves comments, scalar quoting, spacing, terminators and the body', () => {
    const doc = '---\r\n# chapter\r\nword-goal:   "1,000" # draft\r\nname: "One"\r\n...\r\nBody'
    expect(apply(doc, 2000)).toBe(doc.replace('1,000', '2000'))
    expect(apply(doc, null)).toBe(doc.replace('word-goal:   "1,000" ', ''))
    expect(apply('---\nword-goal: 40\n---', null)).toBe('')
  })

  it('leaves nested properties and block scalars intact', () => {
    const doc = '---\nmeta:\n  word-goal: 99\ndraft: |\n  word-goal: 42\n---\nStart'
    const added = apply(doc, MAX_WORD_GOAL)
    expect(apply(added, null)).toBe(doc)
  })

  it('refuses unsupported YAML or ambiguous keys without modifying the note', () => {
    for (const inner of [
      'word-goal: 30\nword-goal: 70',
      'word-goal: [1, 2]',
      'word-goal: &target 100\nother: *target',
      'word-goal: |\n  100',
      '"word-goal": 100',
      'word-goal: draft',
      'some: [',
      '  title: Prefixed',
      '{title: Test}',
      '- item',
      'title: ' + 'x'.repeat(16_384),
    ]) {
      const doc = '---\n' + inner + '\n---\nBody'
      expect(wordGoalChange(doc, 100)).toBeNull()
      expect(wordGoalChange(doc, null)).toBeNull()
    }
  })

  it('refuses HTML, unclosed headers and invalid goals', () => {
    expect(wordGoalChange('<!doctype html>\n<html></html>', 300)).toBeNull()
    expect(wordGoalChange('---\nname: Plan', 300)).toBeNull()
    for (const goal of [0, -1, 3.1, Infinity, NaN, MAX_WORD_GOAL + 1]) {
      expect(wordGoalChange('Body', goal)).toBeNull()
    }
  })
})
