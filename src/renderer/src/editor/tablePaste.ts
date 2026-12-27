// A spreadsheet puts a rectangle of tab-separated fields on the clipboard.
// Read only its plain text. Never evaluate formulas or interpret cells as HTML.
import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state'
import { context, inFrontMatter, spec } from './formatContext'
import { parseAlign, printTable, splitRow, type Table } from './table'
import { FIRST_ROW, locate, rewrite, type Located } from './tableCommands'

const MAX_TEXT = 512 * 1024
const MAX_CELLS = 20_000
const MAX_COLUMNS = 256
const MARKDOWN_PUNCTUATION = /[\\|`*_~<>[\]&$]/g

// Clipboard fields are literal values, unlike text typed as Markdown. Escape
// every backslash before escaping pipes. Only a quoted line break makes a br.
function escaped(text: string): string {
  let from = 0
  let to = text.length
  while (text[from] === ' ') from++
  while (to > from && text[to - 1] === ' ') to--
  const value = text
    .slice(from, to)
    .replace(MARKDOWN_PUNCTUATION, '\\$&')
    .replace(/\n/g, '<br>')
    .replace(/\t/g, '&#9;')
  return '&#32;'.repeat(from) + value + '&#32;'.repeat(text.length - to)
}

const ADDRESS = /:\/\/|\bwww\.|\w@/i

function literal(text: string): string {
  // Formula arguments can look like autolinks even inside double quotes.
  // Keep those tokens inert in code spans, with pipes and backticks outside.
  if (!/^\s*[=+@-]/.test(text) || !ADDRESS.test(text)) return escaped(text)
  return text
    .split(/([^\s\\|`]+)/)
    .map((piece, i) => (i % 2 && ADDRESS.test(piece) ? '`' + piece + '`' : escaped(piece)))
    .join('')
}

/** Quoted fields can contain tabs, newlines, and double quotes written twice. */
function readGrid(raw: string): string[][] | null {
  const text = raw.replace(/\r\n?/g, '\n')
  // Tab padding in copied Markdown is still Markdown.
  const second = text.split('\n', 2)[1]
  if (
    second?.includes('|') &&
    /^[\t |:-]+$/.test(second) &&
    splitRow(second).every((cell) => parseAlign(cell.text) !== null)
  )
    return null
  const rows: string[][] = []
  let row: string[] = []
  let i = 0
  for (;;) {
    let value = ''
    if (text[i] === '"') {
      i++
      for (;;) {
        const end = text.indexOf('"', i)
        if (end === -1) return null
        value += text.slice(i, end)
        i = end + 1
        if (text[i] !== '"') break
        value += '"'
        i++
      }
    } else {
      const from = i
      while (i < text.length && text[i] !== '\t' && text[i] !== '\n') i++
      value = text.slice(from, i)
    }
    row.push(literal(value))
    if (row.length > MAX_COLUMNS) return null
    if (text[i] === '\t') {
      i++
      continue
    }
    if (i < text.length && text[i] !== '\n') return null
    if (row.length < 2 || (rows[0] && row.length !== rows[0].length)) return null
    rows.push(row)
    if (rows.length * row.length > MAX_CELLS) return null
    if (i + 1 >= text.length) return rows
    row = []
    i++
  }
}

// A single long cell in a tall table can multiply a modest clipboard many
// times over after padding. Bound the result before printing any spaces.
function fits(table: Table, prefixes: readonly string[] = []): boolean {
  const widths = table.align.map(() => 3)
  for (const row of [table.header, ...table.rows]) {
    row.forEach((value, i) => {
      widths[i] = Math.max(widths[i]!, 3 * value.length)
    })
  }
  const prefix = prefixes.reduce((max, text) => Math.max(max, text.length), 0)
  const line = widths.reduce((sum, size) => sum + size + 3, prefix + 2)
  return line * (table.rows.length + 2) <= MAX_TEXT * 4
}

function newTable(state: EditorState, rows: string[][]): TransactionSpec | null {
  const line = state.doc.lineAt(state.selection.main.head)
  if (line.length || !state.selection.main.empty || rows.length < 2) return null
  // Exclude indented text/code made up of tab-prefixed lines.
  if (!rows.some((row) => row[0]) || !rows.some((row) => row.slice(1).some(Boolean))) return null
  const cx = context(state)
  if (!cx || inFrontMatter(cx, line.from) || cx.tree.resolve(line.from).name !== 'Document')
    return null
  const [header, ...body] = rows
  const table: Table = { header: header!, rows: body, align: header!.map(() => 'none') }
  if (!fits(table)) return null
  const { lines, cells } = printTable(table)
  const before = line.number > 1 && state.doc.line(line.number - 1).text.trim() ? '\n' : ''
  const after =
    line.number < state.doc.lines && state.doc.line(line.number + 1).text.trim() ? '\n' : ''
  const source = before + lines.join('\n')
  const cursor = line.from + source.length - lines.at(-1)!.length + cells.at(-1)!.at(-1)!.to
  return spec({ from: line.from, insert: source + after }, EditorSelection.single(cursor))
}

// A text selection may replace whole cells within one line or complete
// rows. Treat a final newline as part of the last row, never as permission
// to replace a cell on the following line. The delimiter holds no data.
function replacement(state: EditorState, at: Located) {
  const { from, to, empty } = state.selection.main
  const first = state.doc.lineAt(from)
  const base = first.from + at.prefixes[at.line]!.length
  const firstCells = splitRow(state.doc.sliceString(base, first.to))
  const cell = firstCells[at.column]
  if (!cell) return null
  if (empty)
    return from >= base + cell.from && from <= base + cell.to ? { width: 0, height: 0 } : null
  if (from > base + cell.textFrom) return null

  const last = state.doc.lineAt(to - 1)
  if (last.to > at.to) return null
  const line = at.line + last.number - first.number
  if (line === 1) return null
  const start = last.from + at.prefixes[line]!.length
  const cells = line === at.line ? firstCells : splitRow(state.doc.sliceString(start, last.to))
  const right = cells.findLastIndex((c) => start + (c.text ? c.textFrom : c.from) < to)
  if (right < at.column) return null
  const end = cells[right]!
  if (end.text && to < start + end.textFrom + end.text.length) return null
  if (line === at.line) return { width: right - at.column + 1, height: 1 }
  if (at.column !== 0 || right !== cells.length - 1) return null
  return { width: at.table.align.length, height: line - Math.max(1, at.line) + 1 }
}

function fill(state: EditorState, at: Located, grid: string[][]): TransactionSpec | null {
  if (at.line === 1) return null
  const replace = replacement(state, at)
  if (!replace) return null
  const width = Math.max(at.table.align.length, at.column + grid[0]!.length)
  if (width > MAX_COLUMNS || width * (at.table.rows.length + grid.length + 2) > MAX_CELLS)
    return null
  const pad = (row: readonly string[]) => [...row, ...Array<string>(width - row.length).fill('')]
  const rows = [at.table.header, ...at.table.rows].map(pad)
  const first = at.line === 0 ? 0 : at.line - FIRST_ROW + 1
  // Fill empty cells or deliberately selected cells. At the first
  // collision insert the remaining rows together, preserving existing data.
  let filled = 0
  for (const values of grid) {
    const target = rows[first + filled]
    if (
      !target ||
      values.some(
        (_, i) => target[at.column + i] !== '' && (filled >= replace.height || i >= replace.width),
      )
    )
      break
    for (const [i, value] of values.entries()) target[at.column + i] = value
    filled++
  }
  const insertAt = first + Math.max(1, filled)
  const added = grid
    .slice(filled)
    .map((values) => pad([...Array<string>(at.column).fill(''), ...values]))
  rows.splice(insertAt, 0, ...added)
  const table: Table = {
    header: rows[0]!,
    rows: rows.slice(1),
    align: Array.from({ length: width }, (_, i) => at.table.align[i] ?? 'none'),
  }
  if (!fits(table, at.prefixes)) return null
  const last = insertAt + added.length - 1
  const { change, cursor } = rewrite(state, at, {
    table,
    line: last === 0 ? 0 : last + FIRST_ROW - 1,
    column: at.column + grid[0]!.length - 1,
    offset: 'end',
  })
  const selection = EditorSelection.single(cursor)
  return change ? spec(change, selection) : { selection, userEvent: 'select', scrollIntoView: true }
}

export function pasteTableData(state: EditorState, text: string): TransactionSpec | null {
  if (
    state.readOnly ||
    state.selection.ranges.length !== 1 ||
    text.length > MAX_TEXT ||
    !text.includes('\t') ||
    !text.trim()
  )
    return null
  const line = state.doc.lineAt(state.selection.main.from)
  if (line.length && !line.text.includes('|')) return null
  const grid = readGrid(text)
  if (!grid) return null
  const at = locate(state, state.selection.main.from)
  return at ? fill(state, at, grid) : newTable(state, grid)
}
