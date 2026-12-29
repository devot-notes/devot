import { describe, expect, it } from 'vitest'
import { sameHeadings } from './headings'
import { taskOutline, matchingTasks } from './taskOutline'

describe('task locations inside a note', () => {
  it('uses the task parser, skipping code and front matter and keeping quoted and nested tasks', () => {
    const markdown = [
      '---',
      '- [ ] skip',
      '---',
      '# Work',
      '> - [ ] book train',
      '- [x] prepare',
      '  - [ ] receipts',
      '~~~',
      '- [ ] skip',
      '~~~',
      '## Home',
      '1. [X] wash',
      '- [ ]',
    ].join('\r\n')
    const rows = taskOutline(markdown)
    expect(rows.map((row) => [row.label, row.line, row.task?.checked, row.task?.section])).toEqual([
      ['book train', 5, false, 'Work'],
      ['prepare', 6, true, 'Work'],
      ['receipts', 7, false, 'Work'],
      ['wash', 12, true, 'Work / Home'],
      ['', 13, false, 'Work / Home'],
    ])
    expect(taskOutline('<!doctype html>\n<html>\n- [ ] skip\n</html>')).toEqual([])
  })

  it('keeps duplicate keys distinct and stable under body edits, and invalidates ambiguous removals', () => {
    const source = '# Work\n- [ ] Call\n- [ ] Call\n# Home\n- [ ] Call'
    const before = taskOutline(source)
    const keys = before.map((task) => task.key)
    expect(new Set(keys).size).toBe(3)
    expect(taskOutline('Text\n' + source).map((task) => task.key)).toEqual(keys)
    expect(sameHeadings(before, taskOutline(source.replace('[ ]', '[x]')))).toBe(false)
    expect(taskOutline(source.replace('- [ ] Call\n', ''))[0]!.key).not.toBe(keys[0])
    expect(taskOutline(source.replace('- [ ] Call\n', ''))[1]!.key).toBe(keys[2])
  })

  it('bounds the section breadcrumb repeated by long task lists without splitting a pair', () => {
    const title = 'A'.repeat(119) + '\u{1f4dd}' + 'B'.repeat(10000)
    const rows = taskOutline('# ' + title + '\n## Practical\n- [ ] Next\n- [x] Read')
    const section = rows[0]!.task!.section
    expect(section).toContain('Practical')
    expect(section).toContain('\u{1f4dd}')
    expect(section.length).toBeLessThan(260)
  })

  it('filters by status and across section words, with literal punctuation', () => {
    const tasks = taskOutline(
      '# Caf\u00e9\n- [ ] Buy (milk)\n- [x] Buy fruit\n# Garden\n- [ ] Water',
    )
    expect(matchingTasks(tasks, 'all', 'buy cafe')).toEqual([0, 1])
    expect(matchingTasks(tasks, 'open', '')).toEqual([0, 2])
    expect(matchingTasks(tasks, 'done', 'fruit')).toEqual([1])
    expect(matchingTasks(tasks, 'open', '(milk)')).toEqual([0])
    expect(matchingTasks(tasks, 'done', 'cafe water')).toEqual([])
  })
})
