import { describe, expect, it } from 'vitest'
import { tableView, tableSlots, sameTableView, columnOffset, nextTableCell } from './tableWindow'

describe('table viewport', () => {
  it('keeps all small tables and only nearby cells of a very wide table, with the right scroll extent', () => {
    const view = tableView(620, 500, 10_000, 1200)
    expect(tableSlots(view, 9, 1).map((slot) => slot.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    const slots = tableSlots(view, 20_000, 3, 19_999)
    expect(slots.length).toBeLessThan(24)
    const indexes = slots.flatMap((slot) => (slot.index === undefined ? [] : [slot.index]))
    expect(indexes.slice(0, 2)).toEqual([0, 3])
    expect(indexes).toContain(63)
    expect(indexes).toContain(65)
    expect(indexes.at(-1)).toBe(19_999)
    expect(slots.reduce((sum, slot) => sum + slot.width, 0)).toEqual(240 + 19_999 * 160)
  })

  it('keeps a full data column accessible beside the title in a narrow pane', () => {
    const view = tableView(240, 250, 0, 0)
    expect(view.titleWidth + view.columnWidth).toBeLessThanOrEqual(240)
    expect(columnOffset(view, 0, 1)).toBe(0)
    expect(columnOffset(view, 0, 2)).toBe(view.columnWidth)
  })

  it('reveals the nearest edge around the sticky title and supports logical RTL offsets', () => {
    const view = tableView(640, 420, -200, 0)
    expect(columnOffset(view, 200, 2)).toBe(160)
    expect(columnOffset(view, 200, 3)).toBe(200)
    expect(columnOffset(view, 200, 4)).toBe(240)
    expect(columnOffset(view, 200, 0)).toBe(0)
    expect(view).toEqual(tableView(640, 420, 200, 0))
  })

  it('skips subcell scroll work and clamps bounce past either edge', () => {
    const view = tableView(640, 420, 1, 1)
    expect(sameTableView(view, tableView(640, 420, 5, 5))).toBe(true)
    expect(sameTableView(view, tableView(640, 420, 201, 101))).toBe(false)
    expect(tableView(640, 420, 0, -999).firstRow).toBe(0)
    const slots = tableSlots(tableView(640, 420, 1e9, 0), 100, 0)
    expect(slots.at(-1)?.index).toBe(99)
    expect(slots.reduce((sum, slot) => sum + slot.width, 0)).toBe(240 + 99 * 160)
  })
})

it('tabs to adjacent cells, wraps across rows and can leave either end of the grid', () => {
  expect(nextTableCell({ row: 1, column: 4 }, 3, 5, false)).toEqual({ row: 2, column: 0 })
  expect(nextTableCell({ row: 1, column: 0 }, 3, 5, true)).toEqual({ row: 0, column: 4 })
  expect(nextTableCell({ row: 0, column: 0 }, 3, 5, true)).toBeUndefined()
  expect(nextTableCell({ row: 2, column: 4 }, 3, 5, false)).toBeUndefined()
})
