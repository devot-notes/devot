import { describe, expect, it } from 'vitest'
import { cardHeights, measureCards, cardOffsets } from './cardHeights'
import { spacerHeight, windowRuns } from './listWindow'

describe('board height index', () => {
  it('estimates unread heights, shares unchanged measurements and keeps prior renders immutable', () => {
    const original = cardHeights(['a', 'b', 'c', 'd', 'e'])
    const first = measureCards(
      original,
      new Map([
        ['a', 30],
        ['c', 70],
        ['gone', 1000],
      ]),
    )
    const offsets = cardOffsets(first, 0, 5, 2)
    expect(Array.from({ length: 6 }, (_, i) => offsets.at(i))).toEqual([0, 32, 84, 156, 208, 260])
    expect(
      measureCards(
        first,
        new Map([
          ['a', 30],
          ['b', 0],
          ['d', NaN],
        ]),
      ),
    ).toBe(first)
    const second = measureCards(first, new Map([['c', 50]]))
    expect(cardOffsets(second, 0, 5, 2).at(5)).toBe(210)
    expect(offsets.at(5)).toBe(260)
    expect(cardOffsets(original, 0, 5, 2).at(5)).toBe(10)
    const part = cardOffsets(first, 1, 3, 2)
    expect(spacerHeight(part, 0, 2, 2)).toBe(122)
  })

  it('keeps measured heights by card id across moves and removes deleted cards from the estimate', () => {
    const known = measureCards(
      cardHeights(['a', 'b', 'c', 'd']),
      new Map([
        ['a', 60],
        ['c', 40],
        ['b', 200],
      ]),
    )
    const reordered = cardHeights(['c', 'a', 'd', 'new'], known)
    expect(reordered.index.get('a')).toBe(1)
    const offsets = cardOffsets(reordered, 0, 4, 0)
    expect(Array.from({ length: 5 }, (_, i) => offsets.at(i))).toEqual([0, 40, 100, 150, 200])
    expect(cardHeights(['d', 'new'], reordered).measured).toBe(false)
    expect(cardHeights([], known).index.size).toBe(0)
  })

  it('finds a deep viewport without reading offscreen rows again', () => {
    const ids = Array.from({ length: 100_000 }, (_, i) => String(i))
    const measured = measureCards(
      cardHeights(ids),
      new Map([
        ['10', 40],
        ['50001', 80],
        ['90000', 60],
      ]),
    )
    const offsets = cardOffsets(measured, 0, ids.length, 3)
    let reads = 0
    const runs = windowRuns(
      {
        length: offsets.length,
        at: (i) => {
          reads++
          return offsets.at(i)
        },
      },
      3,
      { top: 63 * 60_000, height: 630 },
      0,
      [99_999],
    )
    expect(runs).toEqual([
      [60_000, 60_010],
      [99_999, 100_000],
    ])
    expect(reads).toBeLessThan(40)
  })
})

it('uses a list’s existing entry index for measurements across sections and sparse reorders', () => {
  const order = Array.from({ length: 100_000 }, (_, i) => String(i))
  order[0] = 'section:pinned'
  const index = new Map(order.map((id, i) => [id, i]))
  const original = cardHeights(order, undefined, index)
  expect(original.index === index).toBe(true)
  const sized = measureCards(
    original,
    new Map([
      ['section:pinned', 28],
      ['2', 72],
    ]),
  )
  const reversed = [...order].reverse()
  const reordered = cardHeights(reversed, sized, new Map(reversed.map((id, i) => [id, i])))
  const offsets = cardOffsets(reordered, order.length - 3, 3, 0)
  expect([offsets.at(1), offsets.at(2), offsets.at(3)]).toEqual([72, 122, 150])
})
