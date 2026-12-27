import { noteLink } from '../../../core/links'
import type { GraphEdge, GraphNote } from '../../../core/graph'

/** Both sets iterate from the start note to the end, and also support fast
 * membership checks while painting the highlighted chain. */
export interface LinkPath {
  nodes: ReadonlySet<number>
  edges: ReadonlySet<GraphEdge>
}

/** Only visible explicit note-to-note links count. Undefined means an endpoint
 * isn't present; null means no route in this particular view. */
export function shortestLinkPath(
  graph: { notes: readonly Pick<GraphNote, 'id' | 'kind'>[]; edges: readonly GraphEdge[] },
  source: string,
  target: string,
  directed: boolean,
): LinkPath | null | undefined {
  const { notes, edges } = graph
  const from = notes.findIndex((n) => n.kind === 'note' && n.id === source)
  const to = notes.findIndex((n) => n.kind === 'note' && n.id === target)
  if (from < 0 || to < 0) return undefined
  const links: GraphEdge[][] = []
  for (const edge of edges) {
    if (
      edge.kind !== 'link' ||
      notes[edge.source]?.kind !== 'note' ||
      notes[edge.target]?.kind !== 'note'
    )
      continue
    ;(links[edge.source] ??= []).push(edge)
    if (!directed || edge.bidirectional) (links[edge.target] ??= []).push(edge)
  }

  // BFS keeps one predecessor per visited note, even for a cyclic graph.
  const previous: GraphEdge[] = []
  const queue = [from]
  const other = (id: number, edge: GraphEdge) => (edge.source === id ? edge.target : edge.source)
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!
    if (current === to) {
      const chain: GraphEdge[] = []
      const nodes = [to]
      for (let at = to; at !== from;) {
        const edge = previous[at]!
        at = other(at, edge)
        chain.push(edge)
        nodes.push(at)
      }
      return { nodes: new Set(nodes.reverse()), edges: new Set(chain.reverse()) }
    }
    for (const edge of links[current] ?? []) {
      const next = other(current, edge)
      if (next === from || previous[next]) continue
      previous[next] = edge
      queue.push(next)
    }
  }
  return null
}

/** Arrows describe the links in the graph, even when a step follows a backlink. */
export function pathMarkdown(
  notes: readonly Pick<GraphNote, 'id' | 'title'>[],
  path: LinkPath,
  untitled: string,
): string {
  const edges = [...path.edges]
  return [...path.nodes]
    .map((index, step) => {
      const note = notes[index]!
      const edge = edges[step - 1]
      const direction = !edge ? '' : edge.bidirectional ? '↔ ' : edge.target === index ? '→ ' : '← '
      return String(step + 1) + '. ' + direction + noteLink(note.title || untitled, note.id)
    })
    .join('\n')
}
