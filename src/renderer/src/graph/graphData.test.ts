import { expect, it } from 'vitest'
import { linkGraphView, type GraphView, type GraphNote, type GraphEdge } from '../../../core/graph'
import { shareGraphData } from './graphData'

const graph = linkGraphView(
  {
    notes: [
      { id: 'a', title: 'A', tagIds: ['alpha', 'beta'] },
      { id: 'b', title: 'B' },
      { id: 'c', title: 'C' },
    ],
    links: [
      ['a', 'b'],
      ['c', 'b'],
    ],
  },
  { showSemantic: true, semanticEdges: [{ source: 'a', target: 'c', score: 0.8142 }] },
)

it('keeps the arrays of an equal refresh and a fresh identity for the source inspector', () => {
  expect(shareGraphData(undefined, graph)).toBe(graph)
  let prior = graph
  for (let i = 0; i < 20; i++) {
    const next = shareGraphData(prior, structuredClone(graph))
    expect(next).not.toBe(prior)
    expect(next.edges).toBe(graph.edges)
    expect(next.links).toBe(graph.links)
    expect(next.notes).toBe(graph.notes)
    prior = next
  }
})

it('respects every node, edge, pair, count and layer change in a replacement snapshot', () => {
  const check = (change: (view: GraphView) => void) => {
    const next = structuredClone(graph)
    change(next)
    const shown = shareGraphData(graph, next)
    expect(shown).toEqual(next)
    expect(shown).not.toEqual(graph)
  }
  const first = graph.notes[0]!
  const replacement: GraphNote = {
    id: 'd',
    x: first.x + 1,
    y: first.y + 1,
    title: 'Changed',
    kind: 'unresolved',
    color: 'focus',
    links: 42,
    inLinks: 43,
    outLinks: 44,
    isOrphan: !first.isOrphan,
    bookId: 'book',
    status: 'active',
    tagIds: ['a'],
  }
  for (const [key, value] of Object.entries(replacement)) {
    check(({ notes }) => {
      Object.assign(notes[0]!, { [key]: value })
    })
  }
  check(({ notes }) => {
    notes[0]!.tagIds.reverse()
  })
  check(({ notes }) => {
    notes.pop()
  })
  check(({ notes }) => {
    notes.reverse()
  })
  const edge: GraphEdge = { source: 1, target: 1, kind: 'link', bidirectional: false, score: 0.899 }
  for (const [key, value] of Object.entries(edge)) {
    check(({ edges }) => {
      Object.assign(edges.at(-1)!, { [key]: value })
    })
  }
  check(({ edges }) => {
    edges[0]!.bidirectional = true
  })
  check(({ edges }) => {
    edges.reverse()
  })
  check(({ edges }) => {
    edges.pop()
  })
  check(({ links }) => {
    links.reverse()
  })
  check(({ links }) => {
    links.pop()
  })
  check((view) => {
    view.capped = true
  })
  check((view) => {
    view.linkCount++
  })
  check((view) => {
    view.semanticCount++
  })
})

it('keeps keyboard row data when only the relation layer changes', () => {
  const changed = structuredClone(graph)
  changed.edges.pop()
  changed.semanticCount--
  const next = shareGraphData(graph, changed)
  expect(next.notes).toBe(graph.notes)
  expect(next.edges).toBe(changed.edges)
  expect(next).toEqual(changed)
})
