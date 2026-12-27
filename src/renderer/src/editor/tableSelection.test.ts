import { history, redo, undo } from '@codemirror/commands'
import {
  EditorSelection,
  EditorState,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { noteMarkdown } from './markdown'
import { parseTable } from './table'
import { TABLE_COMMANDS, inTable, tableCommand, type TableCommandId } from './tableCommands'
import { writeBlocks } from './write/blocks'
import { writeFocusTracking } from './write/focus'
import { writeTables } from './write/tableGrid'

const raw = [
  '| A | B | C | D |',
  '| - | :- | :-: | -: |',
  '| a1 | b1 | c1 | d1 |',
  '| a2 | b2 | c2 | d2 |',
  '| a3 | b3 | c3 | d3 |',
  '| a4 | b4 | c4 | d4 |',
].join('\n')
const selected = (
  start: string,
  end: string,
  options: { grid?: boolean; reverse?: boolean; doc?: string; readOnly?: boolean } = {},
) => {
  const { grid, reverse, doc = raw, readOnly = false } = options
  const from = doc.indexOf(start)
  const to = doc.indexOf(end, from) + end.length
  return EditorState.create({
    doc,
    selection: reverse ? { anchor: to, head: from } : { anchor: from, head: to },
    extensions: [
      noteMarkdown,
      history(),
      EditorState.readOnly.of(readOnly),
      EditorState.allowMultipleSelections.of(true),
      ...(grid ? [writeFocusTracking, writeBlocks, writeTables] : []),
    ],
  })
}
const data = (state: EditorState) => parseTable(state.doc.toString().split('\n'))!
const names = (state: EditorState) => data(state).rows.map((row) => row[0])
function run(state: EditorState, id: TableCommandId) {
  const tr = TABLE_COMMANDS[id](state)
  expect(tr).not.toBeNull()
  return state.update(tr!).state
}
function press(state: EditorState, id: TableCommandId) {
  let next = state
  const handled = tableCommand(id)({
    state,
    dispatch: (tr: TransactionSpec) => {
      next = state.update(tr).state
    },
  } as unknown as EditorView)
  return { handled, next }
}
function checkUndo(before: EditorState, after: EditorState) {
  let state = after
  const dispatch = (tr: Transaction) => {
    state = tr.state
  }
  expect(undo({ state, dispatch })).toBe(true)
  expect(state.doc.eq(before.doc)).toBe(true)
  expect(state.selection.eq(before.selection)).toBe(true)
  expect(redo({ state, dispatch })).toBe(true)
  expect(state.doc.eq(after.doc)).toBe(true)
}
describe.each([
  { mode: 'Write', grid: true },
  { mode: 'source', grid: false },
])('selected table operations in $mode', ({ grid }) => {
  it('moves selected body rows in order, keeps the backwards selection and stops at the header', () => {
    const before = selected('b2', 'c3', { grid, reverse: true })
    const { handled, next } = press(before, 'moveRowUp')
    expect(handled).toBe(true)
    expect(names(next)).toEqual(['a2', 'a3', 'a1', 'a4'])
    expect(next.selection.main.anchor).toBeGreaterThan(next.selection.main.head)
    expect(press(next, 'moveRowUp')).toEqual({ handled: true, next })
    const down = press(next, 'moveRowDown').next
    expect(names(down)).toEqual(['a1', 'a2', 'a3', 'a4'])
    expect(names(press(down, 'moveRowDown').next)).toEqual(['a1', 'a4', 'a2', 'a3'])
    checkUndo(before, next)
  })
  it('deletes only selected body rows and inserts beside the selected block regardless of direction', () => {
    const before = selected('a2', 'd3', { grid, reverse: true })
    const after = run(before, 'deleteRow')
    expect(names(after)).toEqual(['a1', 'a4'])
    expect(data(after).align).toEqual(['none', 'left', 'center', 'right'])
    expect(names(run(before, 'insertRowBelow'))).toEqual(['a1', 'a2', 'a3', '', 'a4'])
    expect(names(run(selected('a2', 'd3', { grid }), 'insertRowAbove'))).toEqual([
      'a1',
      '',
      'a2',
      'a3',
      'a4',
    ])
    checkUndo(before, after)
  })
  it('moves adjacent columns with their contents and alignments, and keeps them selected', () => {
    const before = selected('b2', 'c2', { grid })
    const after = run(before, 'moveColumnRight')
    const table = data(after)
    expect(table.header).toEqual(['A', 'D', 'B', 'C'])
    expect(table.align).toEqual(['none', 'right', 'left', 'center'])
    expect(table.rows[0]).toEqual(['a1', 'd1', 'b1', 'c1'])
    expect(TABLE_COMMANDS.moveColumnRight(after)).toBeNull()
    expect(data(run(after, 'moveColumnLeft'))).toEqual(data(before))
    checkUndo(before, after)
  })
  it('aligns or removes a selected span of columns without changing other cells', () => {
    const before = selected('b2', 'c2', { grid, reverse: true })
    const after = press(before, 'alignRight').next
    expect(data(after).align).toEqual(['none', 'right', 'right', 'right'])
    expect(after.selection.main.anchor).toBeGreaterThan(after.selection.main.head)
    expect(data(run(after, 'alignNone')).align).toEqual(['none', 'none', 'none', 'right'])
    expect(data(run(after, 'deleteColumn'))).toEqual({
      header: ['A', 'D'],
      align: ['none', 'right'],
      rows: [
        ['a1', 'd1'],
        ['a2', 'd2'],
        ['a3', 'd3'],
        ['a4', 'd4'],
      ],
    })
    expect(TABLE_COMMANDS.deleteColumn(selected('a2', 'd2', { grid }))).toBeNull()
    expect(data(run(before, 'insertColumnRight')).header).toEqual(['A', 'B', 'C', '', 'D'])
    expect(data(run(selected('b2', 'c2', { grid }), 'insertColumnLeft')).header).toEqual([
      'A',
      '',
      'B',
      'C',
      'D',
    ])
    checkUndo(before, after)
  })
})
it('uses an exclusive ending line and never deletes the following row or the paragraph below a table', () => {
  const doc = raw + '\n\nTail'
  const middle = selected('| a2', 'd3 |\n', { doc })
  expect(run(middle, 'deleteRow').doc.toString()).not.toContain('a3')
  expect(run(middle, 'deleteRow').doc.toString()).toContain('a4')
  const last = selected('| a3', 'd4 |\n', { doc })
  expect(inTable(last)).toBe(true)
  const result = run(last, 'deleteRow')
  expect(result.doc.toString()).toMatch(/d2\s*\|\n\nTail$/)
  checkUndo(last, result)
})
it('preserves list and quotation markers and moves escaped, non-ASCII values with their original rows', () => {
  const doc = raw
    .replace('b2', '\u4e2d\u6587\\|a')
    .replace('c3', '\ud83e\udde9')
    .split('\n')
    .map((line, index) => (index ? '>   ' : '> - ') + line)
    .join('\n')
  const before = selected('\u4e2d', '\ud83e\udde9', { doc })
  const after = run(before, 'moveRowDown')
  const rows = after.doc.toString().split('\n')
  expect(rows[0]).toMatch(/^> - \|/)
  expect(rows.slice(1).every((row) => row.startsWith('>   |'))).toBe(true)
  expect(rows[4]).toContain('\u4e2d\u6587\\|a')
  expect(rows[5]).toContain('\ud83e\udde9')
  checkUndo(before, after)
})
it('leaves ordinary Return and Tab, mixed selections, read-only and multiple carets alone', () => {
  const body = selected('b2', 'c3')
  expect(press(body, 'nextRow').handled).toBe(false)
  expect(press(body, 'nextCell').handled).toBe(false)
  expect(press(body, 'previousCell').handled).toBe(false)
  const mixed = selected('Intro', 'a2', { doc: 'Intro\n\n' + raw })
  const header = selected('B', 'b2')
  const carets = body.update({
    selection: EditorSelection.create([
      EditorSelection.cursor(body.selection.main.from),
      EditorSelection.cursor(body.selection.main.to),
    ]),
  }).state
  for (const state of [mixed, header, carets, selected('a2', 'c2', { readOnly: true })]) {
    expect(TABLE_COMMANDS.deleteRow(state)).toBeNull()
    expect(TABLE_COMMANDS.moveRowDown(state)).toBeNull()
    expect(press(state, 'moveRowUp').handled).toBe(false)
  }
})

it('excludes a neighboring row when only its hidden pipe or padding is touched', () => {
  const source = selected('a1', 'd4')
  const before = source.update({
    selection: { anchor: raw.indexOf('d1') + 2, head: raw.indexOf('a4') },
  }).state
  expect(names(run(before, 'deleteRow'))).toEqual(['a1', 'a4'])
  const whitespace = source.update({
    selection: { anchor: raw.indexOf('d1') + 2, head: raw.indexOf('a2') },
  }).state
  expect(TABLE_COMMANDS.deleteRow(whitespace)).toBeNull()
})

it('excludes neighboring columns when their text is outside the selection', () => {
  const source = selected('a1', 'd1')
  const before = source.update({
    selection: { anchor: raw.indexOf('a1') + 2, head: raw.indexOf('d1') },
  }).state
  expect(data(run(before, 'deleteColumn')).header).toEqual(['A', 'D'])
  const single = source.update({
    selection: { anchor: raw.indexOf('b1'), head: raw.indexOf('c1') },
  }).state
  expect(data(run(single, 'deleteColumn')).header).toEqual(['A', 'C', 'D'])
  const gap = source.update({
    selection: { anchor: raw.indexOf('b1') + 2, head: raw.indexOf('c1') },
  }).state
  expect(TABLE_COMMANDS.deleteColumn(gap)).toBeNull()
})

it('formats a whole table selected with its header but refuses destructive cross-header edits', () => {
  const before = selected('| A', 'd4 |')
  expect(inTable(before)).toBe(true)
  const after = run(before, 'format')
  expect(data(after)).toEqual(data(before))
  expect(after.selection.main.empty).toBe(false)
  expect(TABLE_COMMANDS.deleteRow(before)).toBeNull()
  expect(TABLE_COMMANDS.deleteColumn(before)).toBeNull()
  checkUndo(before, after)
})
