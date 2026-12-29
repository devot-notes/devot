import type { GraphNote, GraphView } from '../../../core/graph'

function sameTags(a: string[], b: string[]) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameNote(a: GraphNote, b: GraphNote): boolean {
  return (
    a.id === b.id &&
    a.x === b.x &&
    a.y === b.y &&
    a.title === b.title &&
    a.kind === b.kind &&
    a.color === b.color &&
    a.links === b.links &&
    a.inLinks === b.inLinks &&
    a.outLinks === b.outLinks &&
    a.isOrphan === b.isOrphan &&
    a.bookId === b.bookId &&
    a.status === b.status &&
    sameTags(a.tagIds, b.tagIds)
  )
}

/** A fresh read can change link excerpts without affecting anything drawn.
 * Keep a new snapshot identity for inspectors. Only identical ordered data
 * can share the existing arrays, including edges referenced by paths. */
export function shareGraphData(previous: GraphView | undefined, next: GraphView): GraphView {
  if (!previous || previous.notes.length !== next.notes.length) return next
  for (let i = 0; i < next.notes.length; i++) {
    if (!sameNote(previous.notes[i]!, next.notes[i]!)) return next
  }
  const shared = { ...next, notes: previous.notes }
  if (previous.edges.length !== next.edges.length || previous.links.length !== next.links.length)
    return shared
  for (let i = 0; i < next.edges.length; i++) {
    const a = previous.edges[i]!
    const b = next.edges[i]!
    if (
      a.source !== b.source ||
      a.target !== b.target ||
      a.kind !== b.kind ||
      a.bidirectional !== b.bidirectional ||
      a.score !== b.score
    )
      return shared
  }
  for (let i = 0; i < next.links.length; i++) {
    const a = previous.links[i]!
    const b = next.links[i]!
    if (a[0] !== b[0] || a[1] !== b[1]) return shared
  }
  shared.edges = previous.edges
  shared.links = previous.links
  return shared
}
