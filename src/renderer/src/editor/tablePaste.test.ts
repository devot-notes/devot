import { history, redo, undo } from '@codemirror/commands'
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { previewShape, previewTexts } from '../../../../tests/support/preview-html'
import { noteMarkdown } from './markdown'
import { pasteTransaction, plainPaste } from './paste'
import { locate } from './tableCommands'
import { writeBlocks } from './write/blocks'
import { writeFocusTracking } from './write/focus'
import { writeTables } from './write/tableGrid'

const TSV = 'Name\tCost\r\nTea\t2\r\nCoffee\t3\r\n'

function state(marked: string, grid = false) {
  const from = marked.indexOf('^')
  const end = marked.indexOf('~')
  return EditorState.create({
    doc: marked.replace('^', '').replace('~', ''),
    selection: { anchor: from, head: end === -1 ? from : end - 1 },
    extensions: [
      noteMarkdown,
      history(),
      EditorState.allowMultipleSelections.of(true),
      ...(grid ? [writeFocusTracking, writeBlocks, writeTables] : []),
    ],
  })
}

function paste(before: EditorState, text = TSV) {
  const spec = pasteTransaction(before, text, 'plain')
  expect(spec).not.toBeNull()
  return before.update(spec!).state
}

function checkHistory(before: EditorState, after: EditorState) {
  let current = after
  const dispatch = (tr: Transaction) => {
    current = tr.state
  }
  expect(undo({ state: current, dispatch })).toBe(true)
  expect(current.doc.toString()).toBe(before.doc.toString())
  expect(current.selection.eq(before.selection)).toBe(true)
  expect(redo({ state: current, dispatch })).toBe(true)
  expect(current.doc.toString()).toBe(after.doc.toString())
}

describe.each([
  { mode: 'source', grid: false },
  { mode: 'Write', grid: true },
])('spreadsheet paste in $mode', ({ grid }) => {
  it('makes a table in a blank paragraph, places the caret in the last value and undoes it once', () => {
    const before = state('Intro\n^\nAfter', grid)
    const after = paste(before)
    expect(after.doc.toString()).toBe(
      'Intro\n\n| Name   | Cost |\n| ------ | ---- |\n| Tea    | 2    |\n| Coffee | 3    |\n\nAfter',
    )
    expect(locate(after)).toMatchObject({ line: 3, column: 1, offset: 1 })
    checkHistory(before, after)
  })

  it('fills an empty rectangle, grows at the right edge and inserts before occupied rows', () => {
    const before = state(
      '| Key | A | B |\n| --- | :-: | --: |\n| key | ^ | |\n| keep | value | 1 |\n\nTail',
      grid,
    )
    const after = paste(before, '1\t2\t3\n4\t5\t6')
    expect(locate(after)).toMatchObject({
      line: 3,
      column: 3,
      offset: 1,
      table: {
        header: ['Key', 'A', 'B', ''],
        align: ['none', 'center', 'right', 'none'],
        rows: [
          ['key', '1', '2', '3'],
          ['', '4', '5', '6'],
          ['keep', 'value', '1', ''],
        ],
      },
    })
    expect(after.doc.toString().endsWith('\n\nTail')).toBe(true)
    checkHistory(before, after)
  })

  it('protects an occupied anchor and its neighbors by inserting new rows below it', () => {
    const before = state('| Name | Amount |\n| --- | --: |\n| Fo^od | 7 |\n| Tax | 2 |', grid)
    const after = paste(before, 'Soup\t12\nDessert\t5')
    expect(locate(after)?.table.rows).toEqual([
      ['Food', '7'],
      ['Soup', '12'],
      ['Dessert', '5'],
      ['Tax', '2'],
    ])
    checkHistory(before, after)
  })

  it('allows a completely selected cell to be replaced but protects the next column', () => {
    const open = state('| A | B |\n| - | - |\n| ^old~ | |', grid)
    expect(locate(paste(open, 'new\tok'))?.table.rows).toEqual([['new', 'ok']])
    const protectedRow = state('| A | B |\n| - | - |\n| ^old~ | keep |', grid)
    const after = paste(protectedRow, 'new\tok')
    expect(locate(after)?.table.rows).toEqual([
      ['old', 'keep'],
      ['new', 'ok'],
    ])
    checkHistory(protectedRow, after)
  })

  it('replaces fully selected columns without touching their neighbors, also backwards', () => {
    const s = state('| A | B | C | D |\n| - | :-: | --: | - |\n| a | ^b\\|x | c~ | d |', grid)
    const before = s.update({
      selection: { anchor: s.selection.main.to, head: s.selection.main.from },
    }).state
    const after = paste(before, '2\t3')
    expect(locate(after)).toMatchObject({
      line: 2,
      column: 2,
      table: { rows: [['a', '2', '3', 'd']], align: ['none', 'center', 'right', 'none'] },
    })
    checkHistory(before, after)
  })

  it('replaces whole rows, keeps the delimiter and never overwrites a row past the selection', () => {
    const before = state(
      '> | A | B |\n> | :- | -: |\n^> | a | b |\n> | c | d |\n~> | e | f |',
      grid,
    )
    const after = paste(before, '1\t2\n3\t4\n5\t6')
    expect(locate(after)).toMatchObject({
      line: 4,
      column: 1,
      table: {
        header: ['A', 'B'],
        align: ['left', 'right'],
        rows: [
          ['1', '2'],
          ['3', '4'],
          ['5', '6'],
          ['e', 'f'],
        ],
      },
    })
    expect(
      after.doc
        .toString()
        .split('\n')
        .every((line) => line.startsWith('> |')),
    ).toBe(true)
    checkHistory(before, after)
  })

  it('can update a whole table from its first cell through its last, keeping alignment', () => {
    const before = state('| ^A | B |\n| :- | -: |\n| a | b~ |', grid)
    const after = paste(before, 'New\tValue\nX\t4')
    expect(locate(after)?.table).toEqual({
      header: ['New', 'Value'],
      align: ['left', 'right'],
      rows: [['X', '4']],
    })
    checkHistory(before, after)
  })

  it('keeps empty cells next to a URL in a pasted spreadsheet row', () => {
    const before = state('| A | B |\n| - | - |\n| ^ | |', grid)
    const tr = before.update(pasteTransaction(before, '\thttps://example.org', 'link')!)
    expect(locate(tr.state)?.table.rows).toEqual([['', 'https://example.org']])
    checkHistory(before, tr.state)
  })

  it('retains a quoted table, its header, alignment and trailing empty cells', () => {
    const before = state('> | ^A | B |\n> | :-- | --: |\n> | old | keep |', grid)
    const after = paste(before, 'new\t')
    expect(after.doc.toString()).toBe(
      '> | A   |    B |\n> | :-- | ---: |\n> | new |      |\n> | old | keep |',
    )
    checkHistory(before, after)
  })
})

it('handles quoted tabs, doubled quotes, embedded newlines and inert spreadsheet values', async () => {
  const text =
    'Name\tData\r\n"A\tB"\t"one\r\ntwo"\r\n"A ""label"""\t=SUM(B1:B3)\r\nx|y\t`a|b`\r\nx\\|y\t<img src=x>\r\n**bold**\t[link](target)'
  const after = paste(state('^'), text)
  const md = after.doc.toString()
  const shape = await previewShape(md)
  expect(shape).toContain('one<br></br>two')
  expect(shape).not.toMatch(/<(img|a|strong|code)>/)
  expect(await previewTexts(md, 'td')).toEqual([
    'A\tB',
    'onetwo',
    'A "label"',
    '=SUM(B1:B3)',
    'x|y',
    '`a|b`',
    'x\\|y',
    '<img src=x>',
    '**bold**',
    '[link](target)',
  ])
})

it('leaves literal text, Markdown, embedded code, prose, multiple cursors and explicit plain paste alone', () => {
  for (const doc of [
    'before ^after',
    '^existing~',
    '```ts\n^\n```',
    '---\ntitle: a\n^\n---',
    '> ^',
    '- ^',
    '    ^',
    '| A | B |\n| -^- | -- |\n| a | b |',
    '| A | B |\n| -- | -- |\n| a^bc~ | |',
    '| A | B |\n| -- | -- |\n| a^bc | def~ |',
    '| A | B |\n| -- | -- |\n| ^abc | de~f |',
    '| A | B |\n| -- | -- |\n| a | ^b |\n| c | d~ |',
    '| A | B |\n| -- | -- |\n| ^a | b |\n| c~ | d |',
    '| A | B |\n| -- | -- |\n| ^a | b |\n\nParagraph~',
  ]) {
    const s = state(doc)
    const result = pasteTransaction(s, TSV, 'plain')
    const plain = plainPaste(s, TSV)!
    expect({ doc, after: s.update(result ?? plain).state.doc.toString() }).toEqual({
      doc,
      after: s.update(plain).state.doc.toString(),
    })
  }
  const cursor = state('^\n').update({
    selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(1)]),
  }).state
  expect(pasteTransaction(cursor, TSV, 'plain')).toBeNull()
  const readonly = EditorState.create({ extensions: [noteMarkdown, EditorState.readOnly.of(true)] })
  expect(pasteTransaction(readonly, TSV, 'plain')).toBeNull()
  const blank = state('^')
  expect(pasteTransaction(state('| A | B |\n| - | - |\n| ^ | |'), '\t', 'plain')).toBeNull()
  expect(blank.update(plainPaste(blank, TSV)!).state.doc.toString()).toBe(TSV.replaceAll('\r', ''))
  for (const text of [
    'a\tb',
    'a\tb\nc',
    'a\tb\nc\td\te',
    'a\tb\n"bad\tquote',
    'a\tb\n"bad"quote\tc',
    '\tfoo\n\tbar',
    'a,b\n1,2',
    'one\ntwo',
  ]) {
    expect({ text, result: pasteTransaction(blank, text, 'plain') }).toEqual({ text, result: null })
  }
})

it('keeps pasted Markdown tables with tab padding and indented code as source', () => {
  const s = state('^')
  for (const text of [
    '| A\t| B |\n| -\t| - |\n| x\t| y |',
    'A\t| B\n--\t| --\nx\t| y',
    '\t\tfirst\n\t\tsecond',
  ]) {
    expect(pasteTransaction(s, text, 'plain')).toBeNull()
  }
})

it('interprets quoted formulas as data even if they contain HTML or links', async () => {
  const formula = '=HYPERLINK("https://example.org","Check")'
  const text = 'Key\tData\nA\t"' + formula.replaceAll('"', '""') + '"\nB\t"<a href=""bad"">X</a>"'
  const md = paste(state('^'), text).doc.toString()
  expect(await previewTexts(md, 'td')).toEqual(['A', formula, 'B', '<a href="bad">X</a>'])
  expect(await previewShape(md)).not.toContain('<a>')
})

it('preserves a block inside a list and a wholly selected cell in either selection direction', () => {
  const s = state('- | A | B |\n  | -- | -- |\n  | ^old~ | |')
  const before = s.update({
    selection: { anchor: s.selection.main.to, head: s.selection.main.from },
  }).state
  const after = paste(before, 'A\tB\nC\tD')
  expect(after.doc.toString()).toBe(
    '- | A   | B   |\n  | --- | --- |\n  | A   | B   |\n  | C   | D   |',
  )
  checkHistory(before, after)
})

it('declines data that would produce a very large padded table before allocating it', () => {
  const source = state('^')
  const text = 'A\tB\n' + 'x'.repeat(10000) + '\t1\n' + 'a\tb\n'.repeat(1000)
  expect(pasteTransaction(source, text, 'plain')).toBeNull()
  expect(pasteTransaction(source, 'a\tb\n'.repeat(50000), 'plain')).toBeNull()
})

it('keeps significant spaces, non-ASCII data, empty fields and backslashes as literal values', async () => {
  const row = ['  A ', 'C:\\temp\\file', '\u4e2d\u6587', '', '1,234.50']
  const text = 'A\tB\tC\tD\tE\n' + row.join('\t')
  const md = paste(state('^'), text).doc.toString()
  expect(await previewTexts(md, 'td')).toEqual(row)
})
