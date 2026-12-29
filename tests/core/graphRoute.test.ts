import { expect, it } from 'vitest'
import { graphRoute } from '../../src/core/notes/graphRoute'
import type { GraphWindow, StorageAdapter } from '../../src/core/storage'
import { shortestLinkPath } from '../../src/renderer/src/graph/linkPath'

type Pair = [string, string]
function library(links: Pair[], stale = false) {
  const calls: GraphWindow[] = []
  const listLinkGraph: StorageAdapter['listLinkGraph'] = async (_, limit, window) => {
    if (!window) throw new Error('unexpected global graph read')
    calls.push(window)
    const selected = new Set(window.ids)
    const inside = window.direction === 'inside'
    const items = links.filter(([s, t]) =>
      inside
        ? !stale && selected.has(s) && selected.has(t)
        : (window.direction !== 'incoming' && selected.has(s)) ||
          (window.direction !== 'outgoing' && selected.has(t)),
    )
    const edges = items.slice(0, limit)
    const notes = [...new Set([...selected, ...edges.flat()])].map((id) => ({
      id,
      title: id,
      bookId: id === 'hidden' ? 'other' : 'work',
    }))
    return { notes, links: edges, linksCapped: items.length > limit }
  }
  return { listLinkGraph, calls }
}
it('meets in the middle without widening beyond the workspace, then checks the chain', async () => {
  const db = library([
    ['a', 'hidden'],
    ['hidden', 'b'],
    ['a', 'c'],
    ['c', 'd'],
    ['d', 'b'],
    ['b', 'd'],
    ['d', 'c'],
    ['d', 'a'],
  ])
  const result = await graphRoute(db, 'a', 'b', true, ['work'])
  const path = shortestLinkPath(result, 'a', 'b', true)!
  expect([...path.nodes].map((i) => result.notes[i]?.id)).toEqual(['a', 'c', 'd', 'b'])
  expect(result.capped).toBe(false)
  expect(db.calls.at(-1)?.direction).toBe('inside')
  expect(db.calls.flatMap((c) => c.ids)).not.toContain('hidden')
  expect(
    shortestLinkPath(await graphRoute(db, 'b', 'a', false, ['work']), 'b', 'a', false)?.edges.size,
  ).toBe(2)
})
it('drops a chain edited between reads instead of returning stale links', async () => {
  const db = library([['a', 'b']], true)
  expect(await graphRoute(db, 'a', 'b', true)).toMatchObject({ notes: [], capped: true })
})
it('does not confuse exhausted budgets with disconnected notes', async () => {
  const db = library(Array.from({ length: 100 }, (_, i) => [String(i), String(i + 1)]))
  expect(await graphRoute(db, '0', '99', false)).toMatchObject({ notes: [], capped: true })
  expect(db.calls.length).toBeLessThanOrEqual(12)
  const hub = library(Array.from({ length: 21000 }, (_, i) => ['a', 'n' + i]))
  expect(await graphRoute(hub, 'a', 'b', false)).toMatchObject({ notes: [], capped: true })
  expect(hub.calls.length).toBe(1)
  expect(await graphRoute(library([]), 'a', 'b', false)).toMatchObject({ notes: [], capped: false })
})
