// Table commands: each finds the GFM table the cursor is in, edits it as data (table.ts) and prints it back
// formatted, as one transaction (`input.format`, isolated history). Outside a table every command does
// nothing and its key goes on to the editor's other bindings (Tab keeps leaving the editor, Return a new line).
import { completionStatus } from '@codemirror/autocomplete'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
  EditorSelection,
  Facet,
  Prec,
  StateEffect,
  type EditorState,
  type Extension,
} from '@codemirror/state'
import { keymap, type Command } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'
import { textDiff } from '../../../core/text'
import { editorTableKeys } from '../commands/registry'
import { editorComposes } from '../ime'
import { registryKeys } from './registryKeys'
import { COMMAND_PARSE_MS, spec, type FormatCommand } from './formatContext'
import {
  cellAt,
  deleteColumn,
  deleteRow,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  parseTable,
  printTable,
  setAlign,
  splitRow,
  type Align,
  type Table,
} from './table'

export type TableCommandId =
  | 'nextCell'
  | 'previousCell'
  | 'nextRow'
  | 'insertRowAbove'
  | 'insertRowBelow'
  | 'deleteRow'
  | 'moveRowUp'
  | 'moveRowDown'
  | 'insertColumnLeft'
  | 'insertColumnRight'
  | 'deleteColumn'
  | 'moveColumnLeft'
  | 'moveColumnRight'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'alignNone'
  | 'format'

export interface Located {
  from: number
  to: number
  prefixes: string[]
  table: Table
  /** The cursor's line in the table (0 the header, 1 the delimiter row, 2 on the rows). */
  line: number
  column: number
  offset: number
  rowStart: boolean
  rowEnd: boolean
  /** Whether nothing but spaces follows the cursor on its line (with or without a closing pipe). */
  lineEnd: boolean
}

interface Point {
  line: number
  column: number
  offset: number | 'end'
  rowEnd?: boolean
}

export interface Target extends Point {
  table: Table
  anchor?: Point
  /** Return on an empty last row: drop it and leave the table below it. */
  exit?: boolean
}

/**
 * Marks the line (by its number) of an empty row that Tab, Return or Insert
 * Row left the cursor in, where a row may be typed by hand (tableTyping.ts).
 */
export const enterEmptyRow = StateEffect.define<number>()

const ROW_NODES = new Set(['TableHeader', 'TableDelimiter', 'TableRow'])

function tableNode(tree: Tree, positions: readonly [number, -1 | 1][]): SyntaxNode | null {
  for (const [pos, side] of positions) {
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent)
      if (n.name === 'Table') return n
  }
  return null
}

type Source = Pick<Located, 'from' | 'to' | 'prefixes' | 'table'> & { first: number; tree: Tree }

// Moving the caret can ask for the toolbar position and state several times.
// Reuse the last table only for the same immutable text and syntax tree.
const parsed = new WeakMap<EditorState['doc'], Source>()

function atCursor(state: EditorState, source: Source, head: number): Located | null {
  const { from, to, prefixes, table, first } = source
  const cursorLine = state.doc.lineAt(head)
  const line = cursorLine.number - first
  if (line < 0 || line >= prefixes.length) return null
  const prefix = prefixes[line]!.length
  const text = cursorLine.text.slice(prefix)
  const ch = head - cursorLine.from - prefix
  const { column, offset, past } = cellAt(text, ch)
  return {
    from,
    to,
    prefixes,
    table,
    line,
    column: Math.min(column, table.align.length - 1),
    offset,
    rowStart: ch <= 0,
    rowEnd: past,
    lineEnd: ch >= text.replace(/[ \t]+$/, '').length,
  }
}

/**
 * The table around the main cursor, or null. Every line of a table holds a
 * pipe, so a line without one is outside any table (the common case, found
 * without the parser: these keys are Tab and Return). Otherwise the tree is
 * parsed through the end of the run of lines with a pipe, which holds the
 * whole table; null when the parser cannot get there in time.
 */
export function locate(state: EditorState, head = state.selection.main.head): Located | null {
  const { doc } = state
  const cursorLine = doc.lineAt(head)
  if (!cursorLine.text.includes('|')) return null
  const previous = parsed.get(doc)
  if (
    previous &&
    head >= previous.from &&
    head <= previous.to &&
    previous.tree === syntaxTree(state)
  )
    return atCursor(state, previous, head)
  let last = cursorLine
  while (last.number < doc.lines) {
    const next = doc.line(last.number + 1)
    if (!next.text.includes('|')) break
    last = next
  }
  const tree = ensureSyntaxTree(state, last.to, COMMAND_PARSE_MS)
  if (!tree) return null
  // The cursor may sit before a quote marker, which is outside the table on its first line.
  const node = tableNode(tree, [
    [head, -1],
    [head, 1],
    [cursorLine.to, -1],
  ])
  if (!node) return null
  const prefixes: string[] = []
  const texts: string[] = []
  let first = -1
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (!ROW_NODES.has(child.name)) continue
    const line = doc.lineAt(child.from)
    if (first < 0) first = line.number
    if (line.number !== first + texts.length) return null
    if ((texts.length === 1) !== (child.name === 'TableDelimiter')) return null
    prefixes.push(doc.sliceString(line.from, child.from))
    texts.push(doc.sliceString(child.from, line.to))
  }
  const table = parseTable(texts)
  if (!table) return null
  const source = {
    from: doc.line(first).from,
    to: doc.line(first + texts.length - 1).to,
    first,
    prefixes,
    table,
    tree,
  }
  parsed.set(doc, source)
  return atCursor(state, source, head)
}

/** Lines of the table: 0 the header, 1 the delimiter row, then a line per row. */
export const FIRST_ROW = 2

const rowIndex = (at: { line: number }) => (at.line < FIRST_ROW ? -1 : at.line - FIRST_ROW)

function layout(at: Located, target: Target) {
  const printed = printTable(target.table)
  const prefix = (i: number) => at.prefixes[Math.min(i, at.prefixes.length - 1)]!
  const lines = printed.lines.map((line, i) => prefix(i) + line)
  if (target.exit) {
    const markers = prefix(lines.length)
    lines.push(markers.trimEnd(), markers)
    const text = lines.join('\n')
    return { text, cursor: text.length, anchor: text.length }
  }
  const offsetOf = (point: Point) => {
    let start = 0
    for (let i = 0; i < point.line; i++) start += lines[i]!.length + 1
    if (point.rowEnd) return start + lines[point.line]!.length
    const span = printed.cells[point.line]![point.column]!
    const length = span.to - span.from
    const offset = point.offset === 'end' ? length : Math.min(point.offset, length)
    return start + prefix(point.line).length + span.from + offset
  }
  const cursor = offsetOf(target)
  return {
    text: lines.join('\n'),
    cursor,
    anchor: target.anchor ? offsetOf(target.anchor) : cursor,
  }
}

/**
 * `target`'s table written over the located one: the change (null when the
 * text stays as it is) and where the cursor goes. The change is only what
 * differs (never half an emoji), so the rest keeps its place in Yjs.
 */
export function rewrite(
  state: EditorState,
  at: Located,
  target: Target,
): { change: { from: number; to: number; insert: string } | null; cursor: number; anchor: number } {
  const { text, cursor, anchor } = layout(at, target)
  const positions = { cursor: at.from + cursor, anchor: at.from + anchor }
  const old = state.doc.sliceString(at.from, at.to)
  if (text === old) return { change: null, ...positions }
  const diff = textDiff(old, text)
  const from = at.from + diff.index
  return { change: { from, to: from + diff.remove, insert: diff.insert }, ...positions }
}

function write(
  state: EditorState,
  at: Located,
  target: Target,
  entersRow: boolean,
): ReturnType<FormatCommand> {
  const { change, cursor, anchor } = rewrite(state, at, target)
  const selection = EditorSelection.single(anchor, cursor)
  const row = entersRow && !target.exit ? target.table.rows[rowIndex(target)] : undefined
  const effects = row?.every((cell) => cell === '')
    ? enterEmptyRow.of(state.doc.lineAt(at.from).number + target.line)
    : []
  if (!change) return { selection, effects, userEvent: 'select', scrollIntoView: true }
  return { ...spec(change, selection), effects }
}

/** The line the cursor's row is on; the delimiter row counts as the header. */
const rowLine = (at: Located) => (at.line === 1 ? 0 : at.line)
const lastLine = (table: Table) => FIRST_ROW + table.rows.length - 1

function below(at: Located): { table: Table; line: number } {
  const line = rowLine(at) === 0 ? FIRST_ROW : rowLine(at) + 1
  const table = line > lastLine(at.table) ? insertRow(at.table, at.table.rows.length) : at.table
  return { table, line }
}

interface Site extends Located {
  rowCount?: number
  columnCount?: number
  backwards?: boolean
}

const ROW_EDITS = new Set<TableCommandId>([
  'moveRowUp',
  'moveRowDown',
  'deleteRow',
  'insertRowBelow',
  'insertRowAbove',
])
const NAVIGATION = new Set<TableCommandId>(['nextRow', 'nextCell', 'previousCell'])

// Padding and pipes are invisible in the grid. Stopping at the first
// character of the next cell must not delete or move that cell too.
function selectedColumns(state: EditorState, at: Located, line: number) {
  const row = state.doc.line(state.doc.lineAt(at.from).number + line)
  const prefix = at.prefixes[line]!.length
  const cells = splitRow(row.text.slice(prefix))
  const base = row.from + prefix
  const { from, to } = state.selection.main
  const left = cells.findIndex((c) => base + (c.text ? c.textFrom + c.text.length : c.to) > from)
  const right = cells.findLastIndex((c) => base + (c.text ? c.textFrom : c.from) < to)
  return left < 0 || right < left ? null : { left, right }
}

// A text selection crossing body lines names whole rows. Within one line,
// a selection crossing cell boundaries names columns. Never infer a block
// across two tables, a delimiter or surrounding prose.
function site(state: EditorState, id?: TableCommandId): Site | null {
  if (state.readOnly || state.selection.ranges.length !== 1) return null
  const range = state.selection.main
  if (range.empty) return locate(state)
  const { doc } = state
  const { from, to } = range
  const backwards = range.head === from
  const start = doc.lineAt(from)
  const end = doc.lineAt(to)
  // Selecting a whole line often includes its newline.
  const last = to === end.from ? to - 1 : to
  const at = locate(state, backwards ? from : last)
  if (!at || from < at.from || last > at.to) return null
  if (start.number !== end.number) {
    const base = doc.lineAt(at.from).number
    let first = start.number - base
    let final = doc.lineAt(last).number - base
    if (id && id !== 'format' && (!ROW_EDITS.has(id) || first < FIRST_ROW)) return null
    if (!selectedColumns(state, at, first)) first++
    if (!selectedColumns(state, at, final)) final--
    if (first > final) return null
    return {
      ...at,
      line: id === 'insertRowBelow' ? final : first,
      column: 0,
      rowCount: final - first + 1,
      backwards,
    }
  }
  if (!id || NAVIGATION.has(id)) return at
  const span = selectedColumns(state, at, at.line)
  if (!span) return null
  const { left, right } = span
  if (ROW_EDITS.has(id)) {
    return left === 0 && right === at.table.align.length - 1
      ? { ...at, rowCount: 1, backwards }
      : at
  }
  if (left === right) return { ...at, column: left }
  return {
    ...at,
    column: id === 'insertColumnRight' ? right : left,
    columnCount: right - left + 1,
    backwards,
  }
}

type TableEdit = (at: Site) => Target | null

const keep = (at: Located, table: Table, column = at.column, line = at.line): Target => ({
  table,
  line,
  column,
  offset: at.offset,
})

// Keep a moved block selected in its original direction so the command
// can repeat. The endpoints use the printed cells, after padding changes.
function retain(at: Site, table: Table, column = at.column, line = at.line): Target {
  if (!at.rowCount && !at.columnCount) return keep(at, table, column, line)
  const start: Point = { line, column: at.rowCount ? 0 : column, offset: 0 }
  const end: Point = {
    line: line + (at.rowCount ?? 1) - 1,
    column: at.rowCount ? table.align.length - 1 : column + at.columnCount! - 1,
    offset: 'end',
  }
  return at.backwards ? { table, ...start, anchor: end } : { table, ...end, anchor: start }
}

const align =
  (a: Align): TableEdit =>
  (at) =>
    retain(at, setAlign(at.table, at.column, a, at.columnCount))

const EDITS: Record<TableCommandId, TableEdit> = {
  nextCell: (at) => {
    if (at.column < at.table.align.length - 1)
      return { table: at.table, line: rowLine(at), column: at.column + 1, offset: 'end' }
    return { ...below(at), column: 0, offset: 'end' }
  },
  previousCell: (at) => {
    const line = rowLine(at)
    if (at.column > 0) return { table: at.table, line, column: at.column - 1, offset: 'end' }
    if (line === 0) return { table: at.table, line, column: 0, offset: 'end' }
    const previous = line === FIRST_ROW ? 0 : line - 1
    return { table: at.table, line: previous, column: at.table.align.length - 1, offset: 'end' }
  },
  nextRow: (at) => {
    const row = rowIndex(at)
    const lastRow = at.table.rows.length - 1
    if (row >= 0 && row === lastRow && at.table.rows[row]!.every((cell) => cell === ''))
      return { table: deleteRow(at.table, row), line: 0, column: 0, offset: 0, exit: true }
    // At the end of a row (where a row typed by hand ends, with or without
    // its closing pipe) and on the delimiter row, which has no cell text
    // whose column is worth keeping, the next row starts at its beginning.
    const first = at.line === 1 || at.lineEnd
    return { ...below(at), column: first ? 0 : at.column, offset: 'end' }
  },
  insertRowBelow: (at) => {
    const row = rowIndex(at) + 1
    const table = insertRow(at.table, row)
    return { table, line: FIRST_ROW + row, column: at.column, offset: 'end' }
  },
  insertRowAbove: (at) => {
    const row = rowIndex(at)
    if (row < 0) return null
    return { table: insertRow(at.table, row), line: at.line, column: at.column, offset: 'end' }
  },
  deleteRow: (at) => {
    const row = rowIndex(at)
    if (row < 0) return null
    const table = deleteRow(at.table, row, at.rowCount)
    const line = row < table.rows.length ? at.line : row > 0 ? at.line - 1 : 0
    return { table, line, column: at.column, offset: 'end' }
  },
  moveRowUp: (at) => {
    const row = rowIndex(at)
    if (row < 1) return null
    return retain(
      at,
      moveRow(at.table, row - 1, row + (at.rowCount ?? 1) - 1),
      at.column,
      at.line - 1,
    )
  },
  moveRowDown: (at) => {
    const row = rowIndex(at)
    const next = row + (at.rowCount ?? 1)
    if (row < 0 || next >= at.table.rows.length) return null
    return retain(at, moveRow(at.table, next, row), at.column, at.line + 1)
  },
  insertColumnLeft: (at) => ({
    table: insertColumn(at.table, at.column),
    line: at.line,
    column: at.column,
    offset: 'end',
  }),
  insertColumnRight: (at) => ({
    table: insertColumn(at.table, at.column + 1),
    line: at.line,
    column: at.column + 1,
    offset: 'end',
  }),
  deleteColumn: (at) => {
    const columns = at.table.align.length
    const count = at.columnCount ?? 1
    if (columns <= count) return null
    const table = deleteColumn(at.table, at.column, count)
    return { table, line: at.line, column: Math.min(at.column, columns - count - 1), offset: 'end' }
  },
  moveColumnLeft: (at) => {
    if (at.column < 1) return null
    const last = at.column + (at.columnCount ?? 1) - 1
    return retain(at, moveColumn(at.table, at.column - 1, last), at.column - 1)
  },
  moveColumnRight: (at) => {
    const next = at.column + (at.columnCount ?? 1)
    if (next >= at.table.align.length) return null
    return retain(at, moveColumn(at.table, next, at.column), at.column + 1)
  },
  alignLeft: align('left'),
  alignCenter: align('center'),
  alignRight: align('right'),
  alignNone: align('none'),
  format: (at) => retain(at, at.table),
}

const ENTER_ROW: ReadonlySet<TableCommandId> = new Set([
  'nextCell',
  'nextRow',
  'insertRowBelow',
  'insertRowAbove',
])

function edit(state: EditorState, at: Site, id: TableCommandId): ReturnType<FormatCommand> {
  const target = EDITS[id](at)
  return target && write(state, at, target, ENTER_ROW.has(id))
}

export const TABLE_COMMANDS = Object.fromEntries(
  (Object.keys(EDITS) as TableCommandId[]).map((id) => [
    id,
    (state: EditorState) => {
      const at = site(state, id)
      return at && edit(state, at, id)
    },
  ]),
) as Record<TableCommandId, FormatCommand>

export interface TableBarStatus {
  disabled: ReadonlySet<TableCommandId>
  align: Align
}

export function tableBarStatus(state: EditorState): TableBarStatus | null {
  const at = locate(state)
  if (!at) return null
  // Status is a boundary check. Never copy or rearrange the table just
  // to decide whether the user could run a command.
  const disabled = new Set<TableCommandId>()
  const row = rowIndex(at)
  const rows = at.table.rows.length
  const columns = at.table.align.length
  if (row < 1) disabled.add('moveRowUp')
  if (row < 0 || row >= rows - 1) disabled.add('moveRowDown')
  if (row < 0 || rows < 2) disabled.add('deleteRow')
  if (at.column === 0) disabled.add('moveColumnLeft')
  if (at.column === columns - 1) disabled.add('moveColumnRight')
  if (columns < 2) disabled.add('deleteColumn')
  return { disabled, align: at.table.align[at.column] ?? 'none' }
}

export function inTable(state: EditorState): boolean {
  return site(state) !== null
}

// Write mode hides the leading pipe, so a caret at a row's start is
// already in its first cell. Keep the key itself in the registry.
export const tableGridAt = Facet.define<(state: EditorState, pos: number) => boolean>()

/**
 * A table key for CodeMirror. False (the key goes on) outside a table, with
 * several cursors or an open completion list. Return and Tab over several
 * lines stay with the editor, while row commands can act on the block. In a
 * table a command that cannot act there (Option+Up on the first row) still
 * takes the key, so the editor's own binding cannot move a line out of it.
 * Return before a row's first character goes on too: the editor's new line
 * opens a line above the row (above a table at the top of a note, or a
 * blank line that ends the table there), unless the table is drawn as a grid.
 */
export function tableCommand(id: TableCommandId): Command {
  return (view) => {
    const { state } = view
    if (editorComposes(view) || completionStatus(state) === 'active') return false
    const at = site(state, id)
    if (!at) return false
    if (id === 'nextRow' && at.rowStart) {
      const { empty, head } = state.selection.main
      if (!empty || !state.facet(tableGridAt).some((shown) => shown(state, head))) return false
    }
    const tr = edit(state, at, id)
    if (tr) view.dispatch(tr)
    return true
  }
}

/** The table keys from the command registry, above the Markdown keymap (whose Return continues lists). */
export const tableKeymap: () => Extension = registryKeys(() =>
  Prec.highest(
    keymap.of(editorTableKeys().map(({ command, key }) => ({ key, run: tableCommand(command) }))),
  ),
)
