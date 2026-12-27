import { it, expect } from 'vitest'
import { pageDestination, pageBox, zoomStep } from './controls'
it('fits the complete page into the stage before zooming without stretching it', () => {
  expect(pageBox(1000, 600, 480, 600, 1)).toEqual({ width: 480, height: 600 })
  expect(pageBox(300, 600, 480, 600, 2)).toEqual({ width: 600, height: 750 })
  expect(pageBox(0, 0, 480, 600, 1)).toBeUndefined()
  expect(pageBox(300, 600, 0, 10, 1)).toBeUndefined()
})
it('uses predictable zoom increments with limits', () => {
  expect(zoomStep(1, 1)).toBe(1.25)
  expect(zoomStep(1.25, -1)).toBe(1)
  expect(zoomStep(1, -1)).toBe(1)
  expect(zoomStep(4, 1)).toBe(4)
})
it('accepts only a decimal page within the document', () => {
  expect(pageDestination(' 002 ', 12)).toBe(2)
  for (const value of ['', ' ', '-2', '0', '1e1', '1.5', '13', '3foo'])
    expect(pageDestination(value, 12)).toBeUndefined()
})
