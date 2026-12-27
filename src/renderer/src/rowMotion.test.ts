import { createListIndex } from './listIndex'
import { describe, expect, it } from 'vitest'
import {
  clipInset,
  enterFrames,
  leaveFrames,
  MAX_ROW_CHANGES,
  flightFrames,
  moveFrames,
  playsChange,
  rowChange,
  rowEnterTiming,
  rowMoveTiming,
} from './rowMotion'

describe('what changed in a list', () => {
  it('finds the rows that came and went', () => {
    const change = rowChange(['a', 'b', 'c'], ['d', 'a', 'c'])
    expect([...change.entered]).toEqual(['d'])
    expect([...change.left]).toEqual(['b'])
    expect(change.reordered).toBe(false)
  })

  it('finds rows that changed order', () => {
    expect(rowChange(['a', 'b', 'c'], ['c', 'a', 'b']).reordered).toBe(true)
    expect(rowChange(['a', 'b'], ['a', 'b']).reordered).toBe(false)
  })

  it('uses ordered IDs to detect every change even when inserted and removed rows mask a reorder', () => {
    const index = createListIndex()
    const before = index([Array.from({ length: 32 }, (_, i) => ({ id: String(i) }))])
    for (let pass = 0; pass < 100; pass++) {
      const after = index([
        Array.from({ length: 39 }, (_, i) => ({ id: String(i) }))
          .filter((_, i) => (i + pass) % 11 !== 0)
          .sort((a, b) => ((Number(a.id) * pass) % 41) - ((Number(b.id) * pass) % 41)),
      ])
      const expected = rowChange(before.order, after.order)
      const change = rowChange(before, after)
      expect([...change.left]).toEqual([...expected.left])
      expect([...change.entered]).toEqual([...expected.entered])
      expect(change.reordered).toBe(expected.reordered)
    }
  })

  it('keeps a move between the first and last of fifty thousand rows eligible for animation', () => {
    const index = createListIndex()
    const rows = Array.from({ length: 50_000 }, (_, i) => ({ id: String(i) }))
    const before = index([rows])
    for (const after of [
      index([[rows.at(-1)!], rows.slice(0, -1)]),
      index([rows.slice(1), [rows[0]!]]),
    ]) {
      const change = rowChange(before, after)
      expect(change).toEqual({ entered: new Set(), left: new Set(), reordered: true })
      expect(playsChange(change, before.order.length)).toBe(true)
    }
    const deleted = index([rows.slice(1)])
    expect(rowChange(before, deleted)).toEqual({
      entered: new Set(),
      left: new Set(['0']),
      reordered: false,
    })
    expect(rowChange(deleted, before)).toEqual({
      entered: new Set(['0']),
      left: new Set(),
      reordered: false,
    })
  })

  it('plays a small change only, never a list with nothing in common', () => {
    expect(playsChange(rowChange(['a'], ['a']), 1)).toBe(false)
    expect(playsChange(rowChange(['a'], ['b', 'a']), 1)).toBe(true)
    expect(playsChange(rowChange(['a'], ['b']), 0)).toBe(false)
    const many = Array.from({ length: MAX_ROW_CHANGES + 1 }, (_, i) => `n${i}`)
    expect(playsChange(rowChange(['a'], ['a', ...many]), 1)).toBe(false)
    expect(playsChange(rowChange(['a', 'b'], ['b', 'a']), 2)).toBe(true)
  })
})

describe('the motion of a row', () => {
  it('slides from its old place', () => {
    expect(moveFrames(-30)).toEqual([
      { transform: 'translateY(-30px)' },
      { transform: 'translateY(0px)' },
    ])
  })

  it('fades in or out without changing its height, so the list is laid out once', () => {
    expect(enterFrames).toEqual([{ opacity: 0 }, { opacity: 1 }])
    expect(leaveFrames()).toEqual([{ opacity: 1 }, { opacity: 0 }])
    expect(JSON.stringify([enterFrames, leaveFrames()])).not.toContain('height')
  })

  it('fades out from how opaque it is, so a row still coming in never brightens', () => {
    expect(leaveFrames(0.3)).toEqual([{ opacity: 0.3 }, { opacity: 0 }])
  })

  it('moves over 380 ms; comes over 380 ms in the sidebar and 300 ms in the note list', () => {
    const slide = { duration: 380, easing: 'cubic-bezier(0.38, 0.7, 0.125, 1)' }
    expect(rowMoveTiming()).toEqual(slide)
    expect(rowEnterTiming('slide')).toEqual(slide)
    expect(rowEnterTiming('grow')).toEqual({ ...slide, duration: 300 })
  })
})

describe('a leaving row drawn only where the list shows', () => {
  const box = { top: 100, right: 300, bottom: 160, left: 0 }

  it('is not clipped inside the list', () => {
    expect(clipInset(box, { top: 0, right: 400, bottom: 900, left: 0 })).toBe('none')
  })

  it('is cut where the list header or the next pane begins', () => {
    expect(clipInset(box, { top: 130, right: 280, bottom: 900, left: 0 })).toBe(
      'inset(30px 20px 0px 0px)',
    )
  })

  it('is not drawn at all once scrolled out of sight', () => {
    expect(clipInset(box, { top: 160, right: 400, bottom: 900, left: 0 })).toBeNull()
  })
})

it('a card changing column flies from where it was to its place', () => {
  expect(flightFrames(-200, 30)).toEqual([
    { transform: 'translate(-200px, 30px)' },
    { transform: 'translate(0px, 0px)' },
  ])
})
