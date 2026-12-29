import { clamp } from '../../core/clamp'
import { sizes } from './theme/tokens'

const px = (value: string) => Number.parseFloat(value)
export const ROW_HEIGHT = px(sizes['size.table-row-height'])
const TITLE_WIDTH = px(sizes['size.table-title-width'])
const COLUMN_WIDTH = px(sizes['size.table-column-width'])
const OVERSCAN_ROWS = 12
const OVERSCAN_COLUMNS = 3

export interface TableCell {
  row: number
  column: number
}

export function tableView(width: number, height: number, left: number, top: number) {
  // At the pane minimum the full-size title would hide every editable column.
  const titleWidth = Math.min(TITLE_WIDTH, Math.floor(width / 2))
  const columnWidth = clamp(width - titleWidth, 1, COLUMN_WIDTH)
  const offset = Math.abs(left)
  const start = Math.max(0, top)
  return {
    width,
    titleWidth,
    columnWidth,
    firstRow: Math.max(0, Math.floor(start / ROW_HEIGHT) - OVERSCAN_ROWS),
    lastRow: Math.ceil((start + (height || ROW_HEIGHT * 30)) / ROW_HEIGHT) + OVERSCAN_ROWS,
    firstColumn: Math.max(1, 1 + Math.floor(offset / columnWidth) - OVERSCAN_COLUMNS),
    lastColumn: 1 + Math.ceil((offset + width - titleWidth) / columnWidth) + OVERSCAN_COLUMNS,
  }
}

type View = ReturnType<typeof tableView>

export const sameTableView = (a: View, b: View) =>
  a.width === b.width &&
  a.firstRow === b.firstRow &&
  a.lastRow === b.lastRow &&
  a.firstColumn === b.firstColumn &&
  a.lastColumn === b.lastColumn

interface Slot {
  /** A missing index is a single spacer for a run of offscreen columns. */
  index?: number
  width: number
}

/** Keep the title, focused cell and editor mounted even when scrolled out of sight. */
export function tableSlots(view: View, count: number, active: number, editing = -1): Slot[] {
  if (count === 0) return []
  const first = count <= 16 ? 1 : Math.min(view.firstColumn, count - 1)
  const end = count <= 16 ? count : Math.min(view.lastColumn, count)
  const kept = new Set<number>()
  for (let index = first; index < end; index++) kept.add(index)
  if (active > 0 && active < count) kept.add(active)
  if (editing > 0 && editing < count) kept.add(editing)
  const slots: Slot[] = [{ index: 0, width: view.titleWidth }]
  let next = 1
  for (const index of [...kept].sort((a, b) => a - b)) {
    if (next < index) slots.push({ width: (index - next) * view.columnWidth })
    slots.push({ index, width: view.columnWidth })
    next = index + 1
  }
  if (next < count) slots.push({ width: (count - next) * view.columnWidth })
  return slots
}

/** Nearest scroll position that exposes a cell past the frozen title, measured from inline start. */
export function columnOffset(view: View, offset: number, column: number): number {
  if (column === 0) return 0
  const start = (column - 1) * view.columnWidth
  if (start < offset) return start
  return Math.max(offset, start + view.columnWidth - (view.width - view.titleWidth))
}

export function nextTableCell(
  cell: TableCell,
  rows: number,
  columns: number,
  back: boolean,
): TableCell | undefined {
  const next = cell.row * columns + cell.column + (back ? -1 : 1)
  return next >= 0 && next < rows * columns
    ? { row: Math.floor(next / columns), column: next % columns }
    : undefined
}
