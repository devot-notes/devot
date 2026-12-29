import { linkGraphView, MAX_GRAPH_LINKS, MAX_GRAPH_NOTES, type GraphView } from '../graph'
import type { LinkGraphNote, StorageAdapter } from '../storage'
import { TEMPLATES_BOOK_ID } from '../templatesBook'

function side(id: string) {
  return { front: [id], parent: new Map<string, string | null>([[id, null]]) }
}

function chain(id: string, parents: ReadonlyMap<string, string | null>) {
  const path: string[] = []
  for (let p: string | null | undefined = id; p != null; p = parents.get(p)) path.push(p)
  return path
}

const empty = (capped: boolean): GraphView => ({
  notes: [],
  edges: [],
  links: [],
  linkCount: 0,
  semanticCount: 0,
  capped,
})

// One complete breadth-first layer on the smaller side at each step. Incoming
// links extend the target side of a directed path. Never read the global graph.
export async function graphRoute(
  storage: Pick<StorageAdapter, 'listLinkGraph'>,
  source: string,
  target: string,
  directed: boolean,
  workspaceBookIds?: readonly string[],
): Promise<GraphView> {
  const scope = workspaceBookIds && new Set(workspaceBookIds)
  if (source === target || scope?.size === 0) return empty(false)
  const allowed = (n: LinkGraphNote) =>
    n.bookId !== TEMPLATES_BOOK_ID && (!scope || (!!n.bookId && scope.has(n.bookId)))
  const start = side(source)
  const end = side(target)
  let left = MAX_GRAPH_LINKS
  let partial = false

  async function confirm(meeting: string) {
    const ids = chain(meeting, start.parent).reverse().concat(chain(meeting, end.parent).slice(1))
    // Re-read the candidate as one snapshot. A move, deletion or concurrent
    // edit must not leave a fabricated link between the two searches.
    const raw = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS, {
      ids,
      direction: 'inside',
    })
    const keep = new Set(ids)
    const notes = raw.notes.filter((n) => keep.has(n.id) && allowed(n))
    if (notes.length !== ids.length) return empty(true)
    const links = raw.links.filter(([a, b]) => keep.has(a) && keep.has(b))
    const pairs = new Set(links.map(([a, b]) => a + '>' + b))
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1]!,
        b = ids[i]!
      if (!pairs.has(a + '>' + b) && (directed || !pairs.has(b + '>' + a))) return empty(true)
    }
    const result = linkGraphView({ notes, links })
    result.capped ||= partial || !!raw.linksCapped
    return result
  }

  for (let round = 0; round < 12 && left > 0; round++) {
    const forward =
      start.front.length < end.front.length ||
      (start.front.length === end.front.length && round % 2 === 0)
    const here = forward ? start : end
    const there = forward ? end : start
    if (here.front.length > MAX_GRAPH_NOTES) return empty(true)
    const frontier = new Set(here.front)
    const raw = await storage.listLinkGraph(TEMPLATES_BOOK_ID, left, {
      ids: here.front,
      direction: !directed ? 'both' : forward ? 'outgoing' : 'incoming',
    })
    partial ||= !!raw.linksCapped || !!raw.notesCapped
    left -= raw.links.length + (raw.unresolved?.length ?? 0)
    const live = new Set(raw.notes.filter(allowed).map((n) => n.id))
    const next: string[] = []
    for (const [a, b] of raw.links) {
      if (!live.has(a) || !live.has(b)) continue
      const outward = directed ? forward : frontier.has(a)
      const prev = outward ? a : b
      const id = outward ? b : a
      if (!frontier.has(prev) || here.parent.has(id)) continue
      here.parent.set(id, prev)
      if (there.parent.has(id)) return confirm(id)
      next.push(id)
    }
    if (!next.length) return empty(partial)
    here.front = next
  }
  return empty(true)
}
