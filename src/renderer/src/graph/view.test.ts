import { describe, expect, it } from 'vitest'
import {
  LabelOrder,
  LabelRows,
  fitCamera,
  MAX_ZOOM,
  neighbourhood,
  noteAt,
  toScreen,
  zoomAt,
} from './view'

const note = (x: number, y: number, links = 0) => ({ id: `${x},${y}`, title: '', x, y, links })

describe('the graph camera', () => {
  it('fits every note inside the canvas, centred, never larger than 1.5', () => {
    const notes = [note(-100, -50), note(100, 50)]
    const camera = fitCamera(notes, 400, 300, 0)
    expect(camera.zoom).toBe(1.5)
    expect(toScreen(camera, note(0, 0))).toEqual({ x: 200, y: 150 })
    const wide = fitCamera([note(-1000, 0), note(1000, 0)], 400, 300, 0)
    expect(toScreen(wide, note(1000, 0)).x).toBeCloseTo(400)
  })

  it('zooms about the pointer, which stays over the same point, within its limits', () => {
    const camera = { zoom: 1, x: 10, y: 20 }
    const zoomed = zoomAt(camera, 2, 110, 120)
    expect(zoomed.zoom).toBe(2)
    expect(toScreen(zoomed, { x: 100, y: 100 })).toEqual({ x: 110, y: 120 })
    expect(zoomAt(camera, 1000, 0, 0).zoom).toBe(MAX_ZOOM)
  })
})

describe('what lies under the pointer', () => {
  it('finds the nearest dot within its radius and a few pixels, or none', () => {
    const notes = [note(0, 0), note(6, 0)]
    const camera = { zoom: 1, x: 0, y: 0 }
    expect(noteAt(notes, camera, 5, 0)).toBe(1)
    expect(noteAt(notes, camera, 1, 1)).toBe(0)
    expect(noteAt(notes, camera, 50, 50)).toBe(-1)
  })

  it("names a note's neighbours, itself included", () => {
    expect(
      [
        ...neighbourhood(
          [
            [0, 1],
            [2, 0],
            [3, 4],
          ],
          0,
        ),
      ].sort(),
    ).toEqual([0, 1, 2])
  })
})

it('picks the nearest live position during a drag without rebuilding note objects', () => {
  const notes = [note(0, 0), note(20, 10)]
  const live = { x: Float64Array.of(20, 0), y: Float64Array.of(10, 0) }
  expect(noteAt(notes, { zoom: 2, x: 12, y: 6 }, 12, 6, 5, live)).toBe(1)
})

it('bins labels without changing collisions at row boundaries or offscreen', () => {
  const rows = new LabelRows(15)
  rows.add(20, -2, 64)
  expect(rows.overlaps(10, 12, 11)).toBe(true)
  expect(rows.overlaps(20, 13, 5)).toBe(false)
  expect(rows.overlaps(84, 0, 10)).toBe(false)
  rows.add(0, 30, 100)
  expect(rows.overlaps(18, 16, 5)).toBe(true)
  expect(rows.overlaps(18, 15, 5)).toBe(false)
})

it('reserves only the current dot footprint in reused label rows', () => {
  const rows = new LabelRows(15)
  rows.addDot(20, 15, 3)
  expect(rows.overlaps(0, 17, 19)).toBe(true)
  expect(rows.overlaps(0, 18, 19)).toBe(false)
  expect(rows.overlaps(0, -3, 19)).toBe(false)
  rows.clear()
  expect(rows.overlaps(0, 17, 19)).toBe(false)
})

it('ranks labels once per graph and preserves stable ties, spotlight and keyboard priorities', () => {
  const labels = new LabelOrder([4, 5, 5, 8, 3, 0].map((links, i) => note(i, 0, links)))
  expect(labels.order(-1, -1, -1, undefined)).toEqual([3, 1, 2, 0, 4, 5])
  const near = new Set([0, 1, 4])
  const focused = labels.order(4, 5, 2, near)
  expect(focused).toEqual([4, 5, 2, 1, 0, 3])
  expect(labels.order(4, 5, 2, near)).toBe(focused)
  expect(labels.order(4, 4, 4, near)).toEqual([4, 1, 0, 3, 2, 5])
  expect(labels.order(1, 2, 2, near)).toEqual([1, 2, 0, 4, 3, 5])
})
