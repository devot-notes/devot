import { transfer } from 'comlink'
import type { GraphEdge, GraphView } from '../../../core/graph'
import type { LinkGraphRequest } from '../../../core/notes/types'

/** Opt-in for the display surfaces. Other callers keep receiving GraphView. */
export type GraphRequest = LinkGraphRequest & { transferEdges?: boolean }

interface GraphFrame extends Omit<GraphView, 'links' | 'edges'> {
  edgeCount: number
  /** Triples of source, target and (kind index * 2 + reciprocal flag). */
  edgeRows: Uint16Array
  /** The explicit undirected pairs, in their original order. */
  linkRows: Uint16Array
  /** One double for each semantic edge in traversal order. */
  scores: Float64Array
}

const kinds: readonly GraphEdge['kind'][] = ['link', 'tag', 'semantic']
const MAX_U16_NODES = 65_536
const MIN_EDGES = 2_000

/** Transfer new buffers only. The worker may still need every edge and
 * score in its cached snapshot for the next presentation or force change. */
export function transferGraph(view: GraphView): GraphFrame | GraphView {
  const { edges, links, notes, linkCount, semanticCount, capped } = view
  if (
    edges.length < MIN_EDGES ||
    notes.length > MAX_U16_NODES ||
    linkCount !== links.length ||
    !Number.isInteger(semanticCount) ||
    semanticCount < 0 ||
    semanticCount > edges.length
  )
    return view
  const valid = (index: number) => Number.isInteger(index) && index >= 0 && index < notes.length
  const edgeRows = new Uint16Array(edges.length * 3)
  const linkRows = new Uint16Array(links.length * 2)
  const scores = new Float64Array(semanticCount)
  let score = 0
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i]!
    const kind = kinds.indexOf(edge.kind)
    if (kind < 0 || !valid(edge.source) || !valid(edge.target)) return view
    if (edge.kind === 'semantic') {
      if (edge.score === undefined) return view
      scores[score++] = edge.score
    } else if (edge.score !== undefined) return view
    edgeRows[i * 3] = edge.source
    edgeRows[i * 3 + 1] = edge.target
    edgeRows[i * 3 + 2] = kind * 2 + Number(edge.bidirectional)
  }
  if (score !== semanticCount) return view
  for (let i = 0; i < links.length; i++) {
    const pair = links[i]!
    if (!valid(pair[0]) || !valid(pair[1])) return view
    linkRows[i * 2] = pair[0]
    linkRows[i * 2 + 1] = pair[1]
  }
  return transfer(
    {
      notes,
      linkCount,
      semanticCount,
      capped,
      edgeCount: edges.length,
      edgeRows,
      linkRows,
      scores,
    },
    [edgeRows.buffer, linkRows.buffer, scores.buffer],
  )
}

function invalid(): never {
  throw new Error('E_COMMAND_FAILED')
}

export function unpackGraph(reply: GraphFrame | GraphView): GraphView {
  if ('edges' in reply) return reply
  const { notes, linkCount, semanticCount, capped, edgeRows, linkRows, scores, edgeCount } = reply
  if (
    !Array.isArray(notes) ||
    notes.length > MAX_U16_NODES ||
    !(edgeRows instanceof Uint16Array) ||
    !(linkRows instanceof Uint16Array) ||
    !(scores instanceof Float64Array) ||
    !Number.isInteger(edgeCount) ||
    !Number.isInteger(linkCount) ||
    edgeRows.length !== edgeCount * 3 ||
    linkRows.length !== linkCount * 2 ||
    scores.length !== semanticCount
  )
    invalid()
  const edges = new Array<GraphEdge>(edgeCount)
  const links = new Array<[number, number]>(linkCount)
  let score = 0
  for (let i = 0; i < edgeCount; i++) {
    const source = edgeRows[i * 3]!
    const target = edgeRows[i * 3 + 1]!
    const code = edgeRows[i * 3 + 2]!
    const kind = kinds[code >> 1]
    if (kind === undefined || source >= notes.length || target >= notes.length) invalid()
    const edge: GraphEdge = { source, target, kind, bidirectional: (code & 1) !== 0 }
    if (kind === 'semantic') edge.score = scores[score++]
    edges[i] = edge
  }
  if (score !== semanticCount) invalid()
  for (let i = 0; i < linkCount; i++) {
    const a = linkRows[i * 2]!
    const b = linkRows[i * 2 + 1]!
    if (a >= notes.length || b >= notes.length) invalid()
    links[i] = [a, b]
  }
  return { notes, edges, links, linkCount, semanticCount, capped }
}
