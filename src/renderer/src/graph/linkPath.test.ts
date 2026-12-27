import { expect, it } from 'vitest'
import type { GraphEdge, GraphNodeKind } from '../../../core/graph'
import { shortestLinkPath } from './linkPath'

const edge = (
  source: number,
  target: number,
  kind: GraphEdge['kind'] = 'link',
  bidirectional = false,
): GraphEdge => ({ source, target, kind, bidirectional })
const fixture = () => ({
  notes: (['note', 'note', 'note', 'note', 'note', 'tag', 'unresolved'] as GraphNodeKind[]).map(
    (kind, i) => ({ kind, id: String(i) }),
  ),
  edges: [
    edge(0, 1),
    edge(1, 2),
    edge(2, 4),
    edge(3, 0),
    edge(3, 4, 'link', true),
    edge(0, 4, 'semantic'),
    edge(0, 5, 'tag'),
    edge(5, 4, 'tag'),
    edge(0, 6),
    edge(6, 4),
  ],
})

it('finds the shortest chain of visible live notes, optionally following link direction', () => {
  const graph = fixture()
  const both = shortestLinkPath(graph, '0', '4', false)!
  expect([...both.nodes]).toEqual([0, 3, 4])
  expect([...both.edges]).toEqual([graph.edges[3], graph.edges[4]])
  expect([...shortestLinkPath(graph, '0', '4', true)!.nodes]).toEqual([0, 1, 2, 4])
  expect([...shortestLinkPath(graph, '4', '0', true)!.nodes]).toEqual([4, 3, 0])
  expect(shortestLinkPath(graph, '0', '6', false)).toBeUndefined()
  expect(shortestLinkPath(graph, '0', 'missing', false)).toBeUndefined()
})

it('rejects tag, semantic and broken-link shortcuts and terminates on cycles', () => {
  const graph = fixture()
  graph.edges = [edge(0, 1), edge(1, 2), edge(2, 0), ...graph.edges.slice(5)]
  expect(shortestLinkPath(graph, '0', '4', false)).toBeNull()
  expect(shortestLinkPath(graph, '0', '4', true)).toBeNull()
  expect([...shortestLinkPath(graph, '1', '1', true)!.nodes]).toEqual([1])
  expect(shortestLinkPath(graph, '1', '1', true)!.edges.size).toBe(0)
})

it('handles a long chain without recursion or retaining a path per search candidate', () => {
  const notes = Array.from({ length: 1500 }, (_, i) => ({ kind: 'note' as const, id: String(i) }))
  const edges = notes.slice(1).map((_, i) => edge(i, i + 1))
  const path = shortestLinkPath({ notes, edges }, '0', '1499', true)!
  expect(path.nodes.size).toBe(1500)
  expect(path.edges.size).toBe(1499)
})
