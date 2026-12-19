import { EditorState } from '@codemirror/state'
import { expect, it } from 'vitest'
import { noteMarkdown } from './markdown'
import { dueChange, taskAtCaret } from './taskDue'

const state = (doc: string, readOnly = false) =>
  EditorState.create({ doc, extensions: [noteMarkdown, EditorState.readOnly.of(readOnly)] })

function set(doc: string, date: string, time = '') {
  const before = state(doc)
  const task = taskAtCaret(before)!
  return before.update(dueChange(task, date, time)).state.doc.toString()
}

it('adds, reschedules and removes just the final date without eating a Markdown hard break', () => {
  const original = '> 1. [ ] Send report  \n- [ ] Another'
  const dated = set(original, '2030-05-01')
  expect(dated).toBe('> 1. [ ] Send report @due(2030-05-01)  \n- [ ] Another')
  const timed = set(dated, '2030-05-02', '09:30')
  expect(taskAtCaret(state(timed))).toMatchObject({ date: '2030-05-02', time: '09:30' })
  expect(set(timed, '')).toBe(original)
})

it('leaves a backslash break at the end and respects escaped backslashes', () => {
  const original = '- [ ] Send\\\n  Follow up'
  const dated = set(original, '2030-05-01', '09:30')
  expect(dated).toBe('- [ ] Send @due(2030-05-01 09:30)\\\n  Follow up')
  expect(set(dated, '')).toBe(original)
  const alone = dated.split('\n')[0]!
  expect(taskAtCaret(state(alone))).toMatchObject({ date: '2030-05-01', time: '09:30' })
  expect(set(alone, '2030-05-02')).toBe('- [ ] Send @due(2030-05-02)\\')
  expect(set(alone, '')).toBe('- [ ] Send\\')
  for (const tail of ['', '\n- [ ] Next', '  \n  Next']) {
    const path = '- [ ] Path\\'
    expect(set(path + tail, '2030-05-01')).toBe(path + ' @due(2030-05-01)' + tail)
  }
  expect(set('- [ ] Path\\\\', '2030-05-01')).toBe('- [ ] Path\\\\ @due(2030-05-01)')
})

it('keeps math separate from code on a continuation line', () => {
  const dated = '- [ ] Demo $a`b$ @due(2035-01-01 17:00)\n  Run `show`'
  expect(taskAtCaret(state(dated))).toMatchObject({ date: '2035-01-01', time: '17:00' })
  expect(taskAtCaret(state('- [ ] Demo $a @due(2035-01-01 17:00)\n  b$'))).toBeNull()
})

it('never edits or appends inside a multiline code sample', () => {
  const sample = '- [ ] Demo `show @due(2035-01-01 17:00)'
  for (const end of ['', '\\']) {
    expect(taskAtCaret(state(sample + end + '\n  here`'))).toBeNull()
  }
  expect(set('- [ ] Demo `show`', '2035-01-01')).toBe('- [ ] Demo `show` @due(2035-01-01)')
})

it('does not offer reminders on read-only notes, completed tasks or examples', () => {
  expect(taskAtCaret(state('- [ ] task', true))).toBeNull()
  for (const doc of ['- [X] done', '    - [ ] example', 'Text [ ]', '- item']) {
    expect(taskAtCaret(state(doc))).toBeNull()
  }
})
