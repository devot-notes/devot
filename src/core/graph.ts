// Knowledge Graph core engine: filters live notes and links (reusing Devot's search syntax),
// resolves colour groups, merges optional tag, unresolved and semantic layers, lays out nodes
// deterministically with Barnes-Hut Fruchterman-Reingold, and provides a pure single-step
// damped physics integrator for interactive node dragging.
import { clamp } from './clamp'
import { searchPlan, resolveSearch, type SearchClause } from './search'
import {
  TAG_COLORS,
  type BookRecord,
  type LinkGraph,
  type LinkGraphNote,
  type NoteStatus,
  type SemanticGraphEdge,
  type TagColor,
  type TagRecord,
} from './storage'

/** Matches MAX_GRAPH_LINKS in src-tauri/src/commands/notes.rs. */
export const MAX_GRAPH_LINKS = 20_000
/** Past this many notes the graph keeps the most linked ones, and says it is capped. */
export const MAX_GRAPH_NOTES = 1_500
/** Default hops away from the focus note in Local Graph. */
export const LOCAL_GRAPH_DEPTH = 2
export const MIN_LOCAL_GRAPH_DEPTH = 1
export const MAX_LOCAL_GRAPH_DEPTH = 5
/** Matches MAX_GRAPH_EDGES in src-tauri/src/semantic/commands.rs. */
export const MAX_SEMANTIC_GRAPH_EDGES = 1_500
export const GLOBAL_SEMANTIC_MIN_SCORE = 0.72
export const GLOBAL_SEMANTIC_TOP_K = 3
export const LOCAL_SEMANTIC_MIN_SCORE = 0.6
export const LOCAL_SEMANTIC_TOP_K = 5

export type GraphColorMode = 'quiet' | 'book' | 'status' | 'tag'
export type GraphNodeKind = 'note' | 'tag' | 'unresolved'
export type GraphEdgeKind = 'link' | 'tag' | 'semantic'

export type GraphColorKey =
  | 'default'
  | 'hub'
  | 'orphan'
  | 'tag'
  | 'unresolved'
  | 'focus'
  | `palette:${TagColor}`
  | `status:${NoteStatus}`
  | `custom:#${string}`

export interface GraphForceConfig {
  center?: number | undefined
  repel?: number | undefined
  link?: number | undefined
  distance?: number | undefined
}

export interface GraphNote {
  id: string
  title: string
  kind: GraphNodeKind
  x: number
  y: number
  /** How many other notes it is explicitly linked with (undirected degree). */
  links: number
  inLinks: number
  outLinks: number
  isOrphan: boolean
  bookId: string | null
  status: NoteStatus
  tagIds: string[]
  color: GraphColorKey
}

export interface GraphEdge {
  source: number
  target: number
  kind: GraphEdgeKind
  bidirectional: boolean
  score?: number | undefined
}

export interface GraphView {
  notes: GraphNote[]
  /** Undirected explicit link pairs into `notes`, kept for simple callers. */
  links: [number, number][]
  /** Full typed edges (explicit directed/bidirectional links, tag edges, semantic edges). */
  edges: GraphEdge[]
  linkCount: number
  semanticCount: number
  /** Notes were left out to stay within MAX_GRAPH_NOTES, or links within MAX_GRAPH_LINKS. */
  capped: boolean
}

export interface GraphOptions {
  focus?: string | undefined
  /** Global-mode focus note to retain under capping without restricting to a local neighborhood. */
  retainFocus?: string | undefined
  focusTitle?: string | undefined
  limit?: number | undefined
  workspaceBookIds?: readonly string[] | undefined
  query?: string | undefined
  /** Pre-resolved IDs for all query alternatives in the current workspace. */
  searchMatchIds?: ReadonlySet<string> | undefined
  depth?: number | undefined
  incoming?: boolean | undefined
  outgoing?: boolean | undefined
  neighborLinks?: boolean | undefined
  showOrphans?: boolean | undefined
  showTags?: boolean | undefined
  showUnresolved?: boolean | undefined
  showSemantic?: boolean | undefined
  colorMode?: GraphColorMode | undefined
  forces?: GraphForceConfig | undefined
  books?:
    | readonly Pick<BookRecord, 'id' | 'name' | 'parentId' | 'iconColor' | 'deletedAt'>[]
    | undefined
  tags?: readonly Pick<TagRecord, 'id' | 'name' | 'color' | 'deletedAt'>[] | undefined
  semanticEdges?: readonly SemanticGraphEdge[] | undefined
}

const DEFAULT_EDGE = 56
const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const WORK = 150_000
const MAX_STEPS = 300
const MIN_STEPS = 40

function hashSlot(id: string): TagColor {
  let h = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const palette: readonly TagColor[] = [
    'blue',
    'purple',
    'green',
    'orange',
    'pink',
    'yellow',
    'red',
    'gray',
  ]
  return palette[(h >>> 0) % palette.length]!
}

function isPaletteTagColor(value: string): value is TagColor {
  return (TAG_COLORS as readonly string[]).includes(value)
}

function resolveColor(
  node: {
    id: string
    kind: GraphNodeKind
    bookId: string | null
    status: NoteStatus
    tagIds: string[]
    links: number
    isOrphan: boolean
  },
  mode: GraphColorMode,
  focus: string | undefined,
  bookById: ReadonlyMap<string, Pick<BookRecord, 'id' | 'iconColor'>>,
  tagById: ReadonlyMap<string, Pick<TagRecord, 'id' | 'color'>>,
): GraphColorKey {
  if (node.kind === 'tag') return 'tag'
  if (node.kind === 'unresolved') return 'unresolved'
  if (focus !== undefined && node.id === focus) return 'focus'
  if (mode === 'quiet') {
    if (node.isOrphan) return 'orphan'
    return node.links >= 4 ? 'hub' : 'default'
  }
  if (mode === 'status') {
    return `status:${node.status}`
  }
  if (mode === 'tag') {
    for (const tid of node.tagIds) {
      const tag = tagById.get(tid)
      if (!tag?.color) continue
      if (isPaletteTagColor(tag.color)) return `palette:${tag.color}`
      if (/^#[0-9a-f]{6}$/.test(tag.color)) return `custom:${tag.color}`
    }
    if (node.tagIds.length > 0) return `palette:${hashSlot(node.tagIds[0]!)}`
    return node.isOrphan ? 'orphan' : 'default'
  }
  // mode === 'book'
  if (node.bookId) {
    const book = bookById.get(node.bookId)
    if (book?.iconColor && isPaletteTagColor(book.iconColor)) {
      return `palette:${book.iconColor}`
    }
    return `palette:${hashSlot(node.bookId)}`
  }
  return node.isOrphan ? 'orphan' : 'default'
}

function compileQuery(
  query: string | undefined,
  liveBooks: readonly Pick<BookRecord, 'id' | 'name' | 'parentId'>[],
  liveTags: readonly Pick<TagRecord, 'id' | 'name'>[],
  bookById: ReadonlyMap<string, Pick<BookRecord, 'id' | 'name'>>,
  tagById: ReadonlyMap<string, Pick<TagRecord, 'id' | 'name'>>,
  searchMatchIds: ReadonlySet<string> | undefined,
): (note: LinkGraphNote) => boolean {
  if (!query || !query.trim()) return () => true
  const { branches } = searchPlan(query)
  if (!branches.length) return () => true
  const matches = branches.map((clauses) =>
    compileBranch(clauses, liveBooks, liveTags, bookById, tagById, searchMatchIds),
  )
  return (note) => matches.some((match) => match(note))
}

function compileBranch(
  clauses: SearchClause[],
  liveBooks: readonly Pick<BookRecord, 'id' | 'name' | 'parentId'>[],
  liveTags: readonly Pick<TagRecord, 'id' | 'name'>[],
  bookById: ReadonlyMap<string, Pick<BookRecord, 'id' | 'name'>>,
  tagById: ReadonlyMap<string, Pick<TagRecord, 'id' | 'name'>>,
  searchMatchIds: ReadonlySet<string> | undefined,
): (note: LinkGraphNote) => boolean {
  const resolved = resolveSearch(clauses, { books: liveBooks, tags: liveTags })
  if (resolved === null) return () => false

  const sets = resolved.sets.map((s) => ({
    kind: s.kind,
    ids: new Set(s.ids),
    negate: s.negate,
  }))
  const text = resolved.text.map((t) => ({
    field: t.field,
    needle: t.value.toLowerCase(),
    negate: t.negate,
  }))
  const pinned = resolved.pinned
  // The graph may omit edges (caps, unresolved or hidden targets). Only the
  // scoped source query can decide link and property conditions, including exclusions.
  const needsIndex = Boolean(resolved.properties?.length) || sets.some((s) => s.kind === 'link')
  if (needsIndex && !searchMatchIds) return () => false
  const useSearchIds = searchMatchIds !== undefined && (text.length > 0 || needsIndex)

  return (note: LinkGraphNote): boolean => {
    if (pinned !== null && Boolean(note.pinned) !== pinned) return false
    const tagIds = note.tagIds ?? []
    for (const cond of sets) {
      let hit = false
      if (cond.kind === 'link') continue
      if (cond.kind === 'book') {
        hit = note.bookId != null && cond.ids.has(note.bookId)
      } else if (cond.kind === 'status') {
        hit = cond.ids.has(note.status ?? 'none')
      } else {
        hit = tagIds.some((id) => cond.ids.has(id))
      }
      if (cond.negate ? hit : !hit) return false
    }
    if (useSearchIds) {
      return searchMatchIds.has(note.id)
    }
    if (text.length === 0) return true
    const titleLower = note.title.toLowerCase()
    for (const cond of text) {
      let hit = false
      if (cond.field === 'title') {
        hit = titleLower.includes(cond.needle)
      } else if (cond.field !== 'any') {
        // Without a full-text search result set, body-only clauses cannot match the title.
        hit = false
      } else {
        hit = titleLower.includes(cond.needle)
        if (!hit && note.bookId) {
          const book = bookById.get(note.bookId)
          if (book && book.name.toLowerCase().includes(cond.needle)) hit = true
        }
        if (!hit) {
          for (const tid of tagIds) {
            const tag = tagById.get(tid)
            if (tag && tag.name.toLowerCase().includes(cond.needle)) {
              hit = true
              break
            }
          }
        }
      }
      if (cond.negate ? hit : !hit) return false
    }
    return true
  }
}

export function localGraphDepth(depth: number | undefined) {
  return clamp(Math.round(depth ?? LOCAL_GRAPH_DEPTH), MIN_LOCAL_GRAPH_DEPTH, MAX_LOCAL_GRAPH_DEPTH)
}

/**
 * Filters and builds the graph topology (notes, optional tags/unresolved nodes, explicit directed
 * links, and optional semantic edges) prior to layout.
 */
export function graphOf(
  raw: LinkGraph,
  options: GraphOptions = {},
): Omit<GraphView, 'notes'> & { notes: Omit<GraphNote, 'x' | 'y'>[] } {
  const limit =
    options.limit !== undefined && Number.isFinite(options.limit)
      ? clamp(Math.floor(options.limit), 0, MAX_GRAPH_NOTES)
      : MAX_GRAPH_NOTES
  const focus = options.focus
  const retainFocus = options.retainFocus
  const activeFocus = focus ?? retainFocus
  const depth = localGraphDepth(options.depth)
  const incoming = options.incoming ?? true
  const outgoing = options.outgoing ?? true
  const neighborLinks = options.neighborLinks ?? true
  const showOrphans = options.showOrphans ?? true
  const showTags = options.showTags ?? false
  const showUnresolved = options.showUnresolved ?? false
  const showSemantic = options.showSemantic ?? false
  const colorMode: GraphColorMode = options.colorMode ?? 'book'
  const books = options.books ?? []
  const tags = options.tags ?? []
  const workspaceSet = options.workspaceBookIds ? new Set(options.workspaceBookIds) : null

  const liveBooks = books.filter((b) => b.deletedAt === null)
  const liveTags = tags.filter((t) => t.deletedAt === null)
  const bookById = new Map(liveBooks.map((b) => [b.id, b]))
  const tagById = new Map(liveTags.map((t) => [t.id, t]))

  const rawById = new Map<string, LinkGraphNote>()
  for (const n of raw.notes) rawById.set(n.id, n)
  for (const [s, t] of raw.links) {
    if (!rawById.has(s)) rawById.set(s, { id: s, title: '' })
    if (!rawById.has(t)) rawById.set(t, { id: t, title: '' })
  }
  if (activeFocus !== undefined && options.focusTitle !== undefined && !rawById.has(activeFocus)) {
    rawById.set(activeFocus, { id: activeFocus, title: options.focusTitle })
  }

  // Deduplicate directed explicit links between live notes in rawById.
  const directedKeys = new Set<string>()
  const directedLinks: [string, string][] = []
  const inCount = new Map<string, number>()
  const outCount = new Map<string, number>()
  for (const [s, t] of raw.links) {
    if (s === t) continue
    const key = `${s}\0${t}`
    if (directedKeys.has(key)) continue
    directedKeys.add(key)
    directedLinks.push([s, t])
    outCount.set(s, (outCount.get(s) ?? 0) + 1)
    inCount.set(t, (inCount.get(t) ?? 0) + 1)
  }

  const queryMatches = compileQuery(
    options.query,
    liveBooks,
    liveTags,
    bookById,
    tagById,
    options.searchMatchIds,
  )

  // Local focus bypasses search and orphan filters, never the workspace boundary.
  const eligible = new Set<string>()
  for (const note of rawById.values()) {
    if (workspaceSet && (note.bookId == null || !workspaceSet.has(note.bookId))) continue
    const isLocalFocus = focus !== undefined && note.id === focus
    if (!isLocalFocus) {
      if (options.searchMatchIds && !options.searchMatchIds.has(note.id)) continue
      if (!queryMatches(note)) continue
      const degree = (inCount.get(note.id) ?? 0) + (outCount.get(note.id) ?? 0)
      if (degree === 0 && !showOrphans) continue
    }
    eligible.add(note.id)
  }

  // Filter directed links to eligible endpoints.
  const activeDirected = directedLinks.filter(([s, t]) => eligible.has(s) && eligible.has(t))

  // Optional semantic edges between eligible notes without an explicit link.
  const activeSemantic: SemanticGraphEdge[] = []
  if (showSemantic && options.semanticEdges) {
    const semSeen = new Set<string>()
    for (const edge of options.semanticEdges) {
      if (edge.source === edge.target) continue
      if (!eligible.has(edge.source) || !eligible.has(edge.target)) continue
      if (
        directedKeys.has(`${edge.source}\0${edge.target}`) ||
        directedKeys.has(`${edge.target}\0${edge.source}`)
      )
        continue
      const key =
        edge.source < edge.target
          ? `${edge.source}\0${edge.target}`
          : `${edge.target}\0${edge.source}`
      if (semSeen.has(key)) continue
      semSeen.add(key)
      activeSemantic.push(edge)
    }
  }

  // Determine kept note IDs (Local BFS when `focus` is set, else all eligible notes).
  let keptIds: string[]
  const bfsDist = new Map<string, number>()
  if (focus !== undefined) {
    if (eligible.has(focus)) bfsDist.set(focus, 0)
    const outAdj = new Map<string, string[]>()
    const inAdj = new Map<string, string[]>()
    for (const [s, t] of activeDirected) {
      const o = outAdj.get(s) ?? []
      o.push(t)
      outAdj.set(s, o)
      const i = inAdj.get(t) ?? []
      i.push(s)
      inAdj.set(t, i)
    }
    let ring = [...bfsDist.keys()]
    for (let step = 0; step < depth; step += 1) {
      const next: string[] = []
      for (const cur of ring) {
        if (outgoing) {
          for (const target of outAdj.get(cur) ?? []) {
            if (!bfsDist.has(target)) {
              bfsDist.set(target, step + 1)
              next.push(target)
            }
          }
        }
        if (incoming) {
          for (const source of inAdj.get(cur) ?? []) {
            if (!bfsDist.has(source)) {
              bfsDist.set(source, step + 1)
              next.push(source)
            }
          }
        }
      }
      ring = next
    }
    // Include 1-hop semantic neighbors of focus when enabled.
    if (showSemantic) {
      for (const e of activeSemantic) {
        if (e.source === focus && !bfsDist.has(e.target)) bfsDist.set(e.target, 1)
        else if (e.target === focus && !bfsDist.has(e.source)) bfsDist.set(e.source, 1)
      }
    }
    keptIds = [...bfsDist.keys()]
  } else {
    keptIds = [...eligible]
  }

  // Preserve paths to the focus before ranking unrelated notes by degree.
  const priorityFocus =
    activeFocus !== undefined && keptIds.includes(activeFocus) ? activeFocus : undefined
  let capped = Boolean(
    raw.notesCapped ||
    (raw.linksCapped ?? raw.links.length + (raw.unresolved?.length ?? 0) >= MAX_GRAPH_LINKS),
  )
  if (keptIds.length > limit) {
    const deg = new Map<string, number>()
    const record = (source: string, target: string) => {
      deg.set(source, (deg.get(source) ?? 0) + 1)
      deg.set(target, (deg.get(target) ?? 0) + 1)
      // Global mode has no BFS. Protect the selected note's immediate peers
      // so a retained node never looks orphaned just because of other hubs.
      if (retainFocus && !focus) {
        if (source === retainFocus) bfsDist.set(target, 1)
        if (target === retainFocus) bfsDist.set(source, 1)
      }
    }
    for (const [source, target] of activeDirected) record(source, target)
    for (const { source, target } of activeSemantic) record(source, target)
    const distance = (id: string) => bfsDist.get(id) ?? MAX_LOCAL_GRAPH_DEPTH + 1
    capped = true
    const head = priorityFocus !== undefined && limit > 0 ? [priorityFocus] : []
    const rest = keptIds
      .filter((id) => id !== priorityFocus)
      .sort(
        (a, b) =>
          distance(a) - distance(b) || (deg.get(b) ?? 0) - (deg.get(a) ?? 0) || (a < b ? -1 : 1),
      )
    keptIds = [...head, ...rest.slice(0, Math.max(0, limit - head.length))]
  }

  keptIds.sort((a, b) => (a < b ? -1 : 1))
  const keptSet = new Set(keptIds)

  // Build final node list: notes + optional unresolved target nodes + optional tag nodes within `limit`.
  const nodes: Omit<GraphNote, 'x' | 'y'>[] = []
  const idxById = new Map<string, number>()
  for (const id of keptIds) {
    const rawNote = rawById.get(id) ?? {
      id,
      title: id === activeFocus ? (options.focusTitle ?? '') : '',
    }
    const idx = nodes.length
    idxById.set(id, idx)
    nodes.push({
      id,
      title: rawNote.title,
      kind: 'note',
      links: 0,
      inLinks: 0,
      outLinks: 0,
      isOrphan: false,
      bookId: rawNote.bookId ?? null,
      status: rawNote.status ?? 'none',
      tagIds: rawNote.tagIds ? [...rawNote.tagIds] : [],
      color: 'default',
    })
  }

  // Explicit edges: enforce local direction & neighborLinks BEFORE collapsing reciprocal pairs.
  const edges: GraphEdge[] = []
  const undirectedLinks: [number, number][] = []
  const edgeIndexByPair = new Map<string, number>()
  for (const [s, t] of activeDirected) {
    if (!keptSet.has(s) || !keptSet.has(t)) continue
    if (focus !== undefined) {
      if (s === focus && !outgoing) continue
      if (t === focus && !incoming) continue
      if (s !== focus && t !== focus && !neighborLinks) {
        const ds = bfsDist.get(s)
        const dt = bfsDist.get(t)
        if (ds === undefined || dt === undefined) continue
        const advancesOut = dt === ds + 1 && outgoing
        const advancesIn = ds === dt + 1 && incoming
        if (!advancesOut && !advancesIn) continue
      }
    }
    const si = idxById.get(s)!
    const ti = idxById.get(t)!
    const pairKey = si < ti ? `${si} ${ti}` : `${ti} ${si}`
    const existing = edgeIndexByPair.get(pairKey)
    if (existing === undefined && edges.length >= MAX_GRAPH_LINKS) {
      capped = true
      continue
    }
    nodes[si]!.outLinks += 1
    nodes[ti]!.inLinks += 1
    if (existing !== undefined) {
      edges[existing]!.bidirectional = true
    } else {
      edgeIndexByPair.set(pairKey, edges.length)
      edges.push({ source: si, target: ti, kind: 'link', bidirectional: false })
      undirectedLinks.push(si < ti ? [si, ti] : [ti, si])
      nodes[si]!.links += 1
      nodes[ti]!.links += 1
    }
  }

  // Unresolved link targets (missing / trashed notes), budgeted within total `limit`.
  if (showUnresolved && raw.unresolved) {
    const unresolvedSeen = new Set<string>()
    for (const [s, t] of raw.unresolved) {
      if (!keptSet.has(s)) continue
      if (focus !== undefined && !outgoing && s === focus) continue
      if (focus !== undefined && !neighborLinks && s !== focus) continue
      if (edges.length >= MAX_GRAPH_LINKS) {
        capped = true
        break
      }
      const uId = `unresolved:${t}`
      let ti = idxById.get(uId)
      if (ti === undefined) {
        if (nodes.length >= limit) {
          capped = true
          continue
        }
        ti = nodes.length
        idxById.set(uId, ti)
        nodes.push({
          id: uId,
          title: t.slice(0, 8),
          kind: 'unresolved',
          links: 0,
          inLinks: 0,
          outLinks: 0,
          isOrphan: false,
          bookId: null,
          status: 'none',
          tagIds: [],
          color: 'unresolved',
        })
      }
      const si = idxById.get(s)!
      const key = `${si}->${ti}`
      if (unresolvedSeen.has(key)) continue
      unresolvedSeen.add(key)
      edges.push({ source: si, target: ti, kind: 'link', bidirectional: false })
      nodes[si]!.outLinks += 1
      nodes[si]!.links += 1
      nodes[ti]!.inLinks += 1
      nodes[ti]!.links += 1
    }
  }

  // Semantic similarity edges.
  let semanticCount = 0
  if (showSemantic) {
    for (const sem of activeSemantic) {
      const si = idxById.get(sem.source)
      const ti = idxById.get(sem.target)
      if (si === undefined || ti === undefined) continue
      if (focus !== undefined && !neighborLinks && sem.source !== focus && sem.target !== focus)
        continue
      if (edges.length >= MAX_GRAPH_LINKS) {
        capped = true
        break
      }
      edges.push({
        source: si,
        target: ti,
        kind: 'semantic',
        bidirectional: true,
        score: sem.score,
      })
      semanticCount += 1
    }
  }

  // Optional Tag diamond nodes, constructed directly from note-tag memberships and budgeted within `limit`.
  if (showTags && (nodes.length >= limit || edges.length >= MAX_GRAPH_LINKS)) {
    capped ||= nodes.some(
      (node) => node.kind === 'note' && node.tagIds.some((id) => tagById.has(id)),
    )
  } else if (showTags) {
    const tagToNotes = new Map<string, number[]>()
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i]!
      if (n.kind !== 'note') continue
      for (const tid of n.tagIds) {
        if (!tagById.has(tid)) continue
        const list = tagToNotes.get(tid)
        if (list) list.push(i)
        else tagToNotes.set(tid, [i])
      }
    }
    const sortedTags = [...tagToNotes.entries()].sort(
      (a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1),
    )
    for (const [tid, noteIndices] of sortedTags) {
      if (nodes.length >= limit) {
        capped = true
        break
      }
      // Tag memberships are not part of the storage link cap. Keep a group
      // whole or omit it; never report more connections than the canvas draws.
      if (edges.length + noteIndices.length > MAX_GRAPH_LINKS) {
        capped = true
        continue
      }
      const tag = tagById.get(tid)!
      const nodeId = `tag:${tid}`
      const tagIdx = nodes.length
      idxById.set(nodeId, tagIdx)
      nodes.push({
        id: nodeId,
        title: `#${tag.name}`,
        kind: 'tag',
        links: noteIndices.length,
        inLinks: 0,
        outLinks: 0,
        isOrphan: false,
        bookId: null,
        status: 'none',
        tagIds: [tid],
        color: 'tag',
      })
      for (const noteIdx of noteIndices) {
        edges.push({ source: noteIdx, target: tagIdx, kind: 'tag', bidirectional: false })
      }
    }
  }

  // Finalize orphan flags & resolve semantic colours.
  for (const node of nodes) {
    if (node.kind === 'note') {
      node.isOrphan = node.links === 0
    }
    node.color = resolveColor(node, colorMode, activeFocus, bookById, tagById)
  }

  return {
    notes: nodes,
    links: undirectedLinks,
    edges,
    linkCount: undirectedLinks.length,
    semanticCount,
    capped,
  }
}

// Barnes-Hut: a cell this much wider than its distance from a node stands in for all its nodes.
const THETA2 = 0.81
const MAX_TREE_DEPTH = 25

class Cells {
  originX: Float64Array
  originY: Float64Array
  mass: Float64Array
  cx: Float64Array
  cy: Float64Array
  size: Float64Array
  child: Int32Array
  leaf: Int32Array
  used = 0
  // Depth-first traversal can leave at most three other quadrants per level.
  readonly stack = new Int32Array(MAX_TREE_DEPTH * 3 + 1)

  constructor(capacity: number) {
    this.originX = new Float64Array(capacity)
    this.originY = new Float64Array(capacity)
    this.mass = new Float64Array(capacity)
    this.cx = new Float64Array(capacity)
    this.cy = new Float64Array(capacity)
    this.size = new Float64Array(capacity)
    this.child = new Int32Array(capacity * 4).fill(-1)
    this.leaf = new Int32Array(capacity)
  }

  // Nearly coincident points can need a long path before splitting into
  // separate quadrants. A fixed 4N capacity silently drops typed-array writes.
  private grow() {
    const next = new Cells(this.mass.length * 2)
    for (const key of [
      'originX',
      'originY',
      'mass',
      'cx',
      'cy',
      'size',
      'child',
      'leaf',
    ] as const) {
      next[key].set(this[key])
    }
    next.used = this.used
    Object.assign(this, next)
  }

  place(at: number, x: number, y: number, half: number) {
    const qx = x >= this.originX[at]! + half ? 1 : 0
    const qy = y >= this.originY[at]! + half ? 1 : 0
    const slot = at * 4 + qx + qy * 2
    let next = this.child[slot]!
    if (next < 0) {
      next = this.cell(half)
      this.child[slot] = next
      this.originX[next] = this.originX[at]! + qx * half
      this.originY[next] = this.originY[at]! + qy * half
    }
    return next
  }

  cell(size: number): number {
    if (this.used === this.mass.length) this.grow()
    const at = this.used++
    this.mass[at] = 0
    this.cx[at] = 0
    this.cy[at] = 0
    this.size[at] = size
    this.leaf[at] = -1
    return at
  }
}

function buildCells(cells: Cells, x: Float64Array, y: Float64Array, count: number) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < count; i += 1) {
    minX = Math.min(minX, x[i]!)
    minY = Math.min(minY, y[i]!)
    maxX = Math.max(maxX, x[i]!)
    maxY = Math.max(maxY, y[i]!)
  }
  const size = Math.max(maxX - minX, maxY - minY, 1)
  cells.child.fill(-1, 0, cells.used * 4)
  cells.used = 0
  const root = cells.cell(size)
  cells.originX[root] = minX
  cells.originY[root] = minY
  for (let i = 0; i < count; i += 1) {
    let at = root
    for (let depth = 0; ; depth += 1) {
      const m = cells.mass[at]!
      cells.cx[at] = (cells.cx[at]! * m + x[i]!) / (m + 1)
      cells.cy[at] = (cells.cy[at]! * m + y[i]!) / (m + 1)
      cells.mass[at] = m + 1
      if (m === 0) {
        cells.leaf[at] = i
        break
      }
      if (depth >= MAX_TREE_DEPTH) break
      const half = cells.size[at]! / 2
      const held = cells.leaf[at]!
      if (held >= 0) {
        cells.leaf[at] = -1
        const moved = cells.place(at, x[held]!, y[held]!, half)
        cells.mass[moved] = 1
        cells.cx[moved] = x[held]!
        cells.cy[moved] = y[held]!
        cells.leaf[moved] = held
      }
      at = cells.place(at, x[i]!, y[i]!, half)
    }
  }
}

type LayoutEdge = readonly [number, number] | Pick<GraphEdge, 'source' | 'target' | 'kind'>

const edgeWeight = (kind: GraphEdgeKind) => (kind === 'semantic' ? 0.32 : kind === 'tag' ? 0.65 : 1)

function edgeEndpoints(edge: LayoutEdge): [number, number, number] {
  if (Array.isArray(edge)) return [edge[0]!, edge[1]!, 1]
  const e = edge as Pick<GraphEdge, 'source' | 'target' | 'kind'>
  const weight = edgeWeight(e.kind)
  return [e.source, e.target, weight]
}

function forceTerms(count: number, forces: GraphForceConfig) {
  const edgeLen = clamp(forces.distance ?? DEFAULT_EDGE, 24, 160)
  const repelScale = clamp(forces.repel ?? 1, 0.25, 3)
  const linkScale = clamp(forces.link ?? 1, 0.25, 3)
  const centerScale = clamp(forces.center ?? 1, 0.1, 3)
  // A disconnected node feels the repulsion of the whole graph (~N/r)
  // without any springs (~r²). Scale gravity to keep its equilibrium
  // radius on the same cube-root scale as the connected component.
  const radius = 1 + Math.cbrt(count)
  const gravity = (0.5 * count * centerScale * Math.sqrt(repelScale)) / (radius * radius)
  return { edgeLen, k2: edgeLen * edgeLen * repelScale, linkScale, gravity }
}

/** Positions for `count` nodes joined by `links`, centred on the origin. */
export function layoutGraph(
  count: number,
  links: readonly LayoutEdge[],
  forces: GraphForceConfig = {},
): { x: Float64Array; y: Float64Array } {
  const { edgeLen, k2, linkScale, gravity } = forceTerms(count, forces)

  const x = new Float64Array(count)
  const y = new Float64Array(count)
  for (let i = 0; i < count; i += 1) {
    const r = edgeLen * Math.sqrt(i + 0.5)
    x[i] = r * Math.cos(i * GOLDEN)
    y[i] = r * Math.sin(i * GOLDEN)
  }
  if (count < 2) return { x, y }

  const dx = new Float64Array(count)
  const dy = new Float64Array(count)
  const cells = new Cells(count * 4 + 16)
  const stack = cells.stack
  const steps = clamp(Math.floor(WORK / count), MIN_STEPS, MAX_STEPS)
  let heat = edgeLen * Math.sqrt(count) * 0.2
  const cool = heat / steps

  // Normalize the two edge formats once instead of allocating a tuple for every spring on every pass.
  const springs = links.map(edgeEndpoints)
  for (let step = 0; step < steps; step += 1) {
    dx.fill(0)
    dy.fill(0)
    buildCells(cells, x, y, count)
    for (let i = 0; i < count; i += 1) {
      let top = 0
      stack[top++] = 0
      while (top > 0) {
        const at = stack[--top]!
        const mass = cells.mass[at]!
        if (mass === 0 || cells.leaf[at] === i) continue
        let ex = x[i]! - cells.cx[at]!
        let ey = y[i]! - cells.cy[at]!
        let d2 = ex * ex + ey * ey
        const s = cells.size[at]!
        const leaf = cells.leaf[at]! >= 0
        if (!leaf && s * s >= THETA2 * d2) {
          for (let q = 0; q < 4; q += 1) {
            const next = cells.child[at * 4 + q]!
            if (next >= 0) stack[top++] = next
          }
          continue
        }
        if (d2 < 0.01) {
          ex = (i % 13) - 6 || 1
          ey = (i % 11) - 5 || 1
          d2 = ex * ex + ey * ey
        }
        const push = (k2 * mass) / d2
        dx[i] = dx[i]! + ex * push
        dy[i] = dy[i]! + ey * push
      }
    }
    for (let i = 0; i < springs.length; i++) {
      const spring = springs[i]!
      const a = spring[0]
      const b = spring[1]
      const weight = spring[2]
      const ex = x[a]! - x[b]!
      const ey = y[a]! - y[b]!
      const pull = (Math.sqrt(ex * ex + ey * ey) / edgeLen) * linkScale * weight
      dx[a] = dx[a]! - ex * pull
      dy[a] = dy[a]! - ey * pull
      dx[b] = dx[b]! + ex * pull
      dy[b] = dy[b]! + ey * pull
    }
    for (let i = 0; i < count; i += 1) {
      dx[i] = dx[i]! - x[i]! * gravity
      dy[i] = dy[i]! - y[i]! * gravity
      const d = Math.sqrt(dx[i]! * dx[i]! + dy[i]! * dy[i]!)
      if (d === 0) continue
      const move = Math.min(d, heat) / d
      x[i] = x[i]! + dx[i]! * move
      y[i] = y[i]! + dy[i]! * move
    }
    heat = Math.max(heat - cool, 0.5)
  }

  let mx = 0
  let my = 0
  for (let i = 0; i < count; i += 1) {
    mx += x[i]!
    my += y[i]!
  }
  mx /= count
  my /= count
  for (let i = 0; i < count; i += 1) {
    x[i] = x[i]! - mx
    y[i] = y[i]! - my
  }
  return { x, y }
}

// A drag keeps its coordinate arrays until the next layout. Reuse quadtree
// storage for those frames without retaining the graph after the canvas drops it.
const physicsTrees = new WeakMap<Float64Array, Cells>()

/**
 * One damped interactive physics step for live node dragging and slider adjustments.
 * Mutates `x`, `y`, `vx`, `vy` in place and returns the cooled alpha.
 */
export function stepGraphPhysics(
  x: Float64Array,
  y: Float64Array,
  vx: Float64Array,
  vy: Float64Array,
  edges: readonly GraphEdge[],
  pinnedIndex: number,
  alpha: number,
  forces: GraphForceConfig = {},
): number {
  const count = x.length
  if (count < 2) return 0
  const { edgeLen, k2, linkScale, gravity } = forceTerms(count, forces)

  // Integrate the same forces as the initial layout with a small damped
  // time step. Switching spring laws here made the entire graph jump on drag.
  const dt = alpha * 0.015
  const damping = 0.78
  let cells = physicsTrees.get(x)
  if (!cells) {
    cells = new Cells(count * 4 + 16)
    physicsTrees.set(x, cells)
  }
  const stack = cells.stack
  buildCells(cells, x, y, count)

  for (let i = 0; i < count; i += 1) {
    let fx = 0
    let fy = 0
    let top = 0
    stack[top++] = 0
    while (top > 0) {
      const at = stack[--top]!
      const mass = cells.mass[at]!
      if (mass === 0 || cells.leaf[at] === i) continue
      let ex = x[i]! - cells.cx[at]!
      let ey = y[i]! - cells.cy[at]!
      let d2 = ex * ex + ey * ey
      const s = cells.size[at]!
      const leaf = cells.leaf[at]! >= 0
      if (!leaf && s * s >= THETA2 * d2) {
        for (let q = 0; q < 4; q += 1) {
          const next = cells.child[at * 4 + q]!
          if (next >= 0) stack[top++] = next
        }
        continue
      }
      if (d2 < 4) {
        ex = (i % 13) - 6 || 1
        ey = (i % 11) - 5 || 1
        d2 = ex * ex + ey * ey + 4
      }
      const push = (k2 * mass) / d2
      fx += ex * push
      fy += ey * push
    }
    fx -= x[i]! * gravity
    fy -= y[i]! * gravity
    vx[i] = (vx[i]! + fx * dt) * damping
    vy[i] = (vy[i]! + fy * dt) * damping
  }

  for (const edge of edges) {
    const { source: a, target: b } = edge
    const weight = edgeWeight(edge.kind)
    const ex = x[b]! - x[a]!
    const ey = y[b]! - y[a]!
    const d = Math.sqrt(ex * ex + ey * ey)
    const pull = (d / edgeLen) * linkScale * weight * dt * damping
    vx[a] = vx[a]! + ex * pull
    vy[a] = vy[a]! + ey * pull
    vx[b] = vx[b]! - ex * pull
    vy[b] = vy[b]! - ey * pull
  }

  for (let i = 0; i < count; i += 1) {
    if (i === pinnedIndex) {
      vx[i] = 0
      vy[i] = 0
      continue
    }
    const speed = Math.hypot(vx[i]!, vy[i]!)
    const maxStep = 24
    if (speed > maxStep) {
      vx[i] = (vx[i]! / speed) * maxStep
      vy[i] = (vy[i]! / speed) * maxStep
    }
    x[i] = x[i]! + vx[i]!
    y[i] = y[i]! + vy[i]!
  }

  return alpha * 0.94
}

/** The graph view: `graphOf`, laid out. */
export function linkGraphView(raw: LinkGraph, options: GraphOptions = {}): GraphView {
  const graph = graphOf(raw, options)
  const { x, y } = layoutGraph(graph.notes.length, graph.edges, options.forces)
  return {
    ...graph,
    notes: graph.notes.map((note, i) => ({
      ...note,
      x: Math.round(x[i]!),
      y: Math.round(y[i]!),
    })),
  }
}

type SnapshotData = Pick<
  GraphOptions,
  'books' | 'tags' | 'semanticEdges' | 'focusTitle' | 'searchMatchIds'
>

/** Keep one topology and layout. Forces move the same edges, and a palette
 * change only recolors the current positions. A new read discards all three. */
export function createGraphSnapshot(raw: LinkGraph, data: SnapshotData = {}) {
  let previous: { key: string; forceKey: string; view: GraphView } | undefined
  return (options: Omit<GraphOptions, keyof SnapshotData> = {}): GraphView => {
    const { colorMode = 'book', forces, focus, retainFocus } = options
    const key = JSON.stringify([
      focus,
      retainFocus,
      options.limit,
      options.workspaceBookIds,
      options.query,
      options.depth,
      options.incoming,
      options.outgoing,
      options.neighborLinks,
      options.showOrphans,
      options.showTags,
      options.showUnresolved,
      options.showSemantic,
    ])
    const forceKey = JSON.stringify([forces?.center, forces?.distance, forces?.link, forces?.repel])
    if (previous?.key !== key) {
      const view = linkGraphView(raw, { ...options, ...data })
      previous = { key, forceKey, view }
      return view
    }
    const books = new Map(data.books?.filter((b) => b.deletedAt === null).map((b) => [b.id, b]))
    const tags = new Map(data.tags?.filter((t) => t.deletedAt === null).map((t) => [t.id, t]))
    const positions =
      previous.forceKey === forceKey
        ? undefined
        : layoutGraph(previous.view.notes.length, previous.view.edges, forces)
    const view = {
      ...previous.view,
      notes: previous.view.notes.map((note, i) => ({
        ...note,
        x: positions ? Math.round(positions.x[i]!) : note.x,
        y: positions ? Math.round(positions.y[i]!) : note.y,
        color: resolveColor(note, colorMode, focus ?? retainFocus, books, tags),
      })),
    }
    if (positions) previous = { key, forceKey, view }
    return view
  }
}
