import {
  MAX_GRAPH_LINKS,
  MAX_GRAPH_NOTES,
  localGraphDepth,
  GLOBAL_SEMANTIC_MIN_SCORE,
  GLOBAL_SEMANTIC_TOP_K,
  createGraphSnapshot,
  type GraphLayoutCache,
  LOCAL_SEMANTIC_MIN_SCORE,
  LOCAL_SEMANTIC_TOP_K,
  MAX_SEMANTIC_GRAPH_EDGES,
} from '../graph'
import { queryNotes } from '../propertySearch'
import {
  excludeTemplates,
  mergeSearchHits,
  resolveSearch,
  searchPlan,
  SEARCH_LIMIT,
} from '../search'
import type {
  BookRecord,
  LinkGraph,
  NoteQuery,
  NoteSummary,
  SemanticGraphEdge,
  StorageAdapter,
  TagRecord,
} from '../storage'
import { TEMPLATES_BOOK_ID } from '../templatesBook'
import type { LinkGraphRequest } from './types'

const probe = MAX_GRAPH_NOTES + 1

async function searchIds(storage: StorageAdapter, query: NoteQuery): Promise<{ id: string }[]> {
  if (query.properties?.length) return queryNotes(storage, query, probe)
  if (storage.searchGraphNoteIds) {
    const ids = await storage.searchGraphNoteIds(query, MAX_GRAPH_NOTES)
    // The dedicated ID command is limited to MAX_GRAPH_NOTES. Only a full
    // page needs an offset probe to distinguish exact results from truncation.
    if (ids.length === MAX_GRAPH_NOTES) {
      const [more] = await storage.searchNotes(query, 1, MAX_GRAPH_NOTES)
      if (more) return [...ids, more.id].map((id) => ({ id }))
    }
    return ids.map((id) => ({ id }))
  }
  const hits: { id: string }[] = []
  while (hits.length < probe) {
    const size = Math.min(SEARCH_LIMIT, probe - hits.length)
    const page = await storage.searchNotes(query, size, hits.length)
    hits.push(...page)
    if (page.length < size) break
  }
  return hits
}

/** Resolve every alternative against the whole scoped library. A graph's recent
 * note window or link budget must never decide which notes match a filter. */
async function filteredGraph(
  storage: StorageAdapter,
  req: LinkGraphRequest,
  books: BookRecord[],
  tags: TagRecord[],
): Promise<{ raw: LinkGraph; searchMatchIds: ReadonlySet<string> }> {
  const liveBooks = books.filter((b) => b.deletedAt === null)
  const liveTags = tags.filter((t) => t.deletedAt === null)
  const nameable = liveBooks.filter((b) => b.id !== TEMPLATES_BOOK_ID)
  const scope = req.workspaceBookIds?.filter((id) => id !== TEMPLATES_BOOK_ID)
  const { branches } = searchPlan(req.query ?? '')
  const pages: { id: string }[][] = []
  if (!scope || scope.length) {
    for (const clauses of branches.length ? branches : [[]]) {
      const query = resolveSearch(clauses, { books: liveBooks, tags: liveTags, nameable })
      if (!query) continue
      if (scope) query.sets.push({ kind: 'book', ids: scope, negate: false })
      pages.push(await searchIds(storage, excludeTemplates(query)))
    }
  }
  const hits = mergeSearchHits(pages, probe)
  let ids = hits.slice(0, MAX_GRAPH_NOTES).map((hit) => hit.id)
  let capped = hits.length > MAX_GRAPH_NOTES
  const focus = req.focus ?? req.retainFocus
  if (focus && capped && scope && !branches.length) {
    // The workspace page is ordered by recency. Reserve the selected note
    // and its in-scope peers even if the entire cluster predates that page.
    const visible = new Set(scope)
    const inScope = (note: { bookId?: string | null }) => !!note.bookId && visible.has(note.bookId)
    if (ids.includes(focus) || (await storage.getSummaries([focus])).some(inScope)) {
      const around = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS, {
        ids: [focus],
        direction: 'both',
      })
      const priority = new Set([focus])
      for (const note of around.notes) if (inScope(note)) priority.add(note.id)
      for (const id of ids) priority.add(id)
      ids = [...priority].slice(0, MAX_GRAPH_NOTES)
    }
  } else if (
    focus &&
    !ids.includes(focus) &&
    (req.focus || (capped && pages.some((page) => page.some((note) => note.id === focus))))
  ) {
    if (ids.length === MAX_GRAPH_NOTES) {
      ids.pop()
      capped = true
    }
    ids.push(focus)
  }
  // When hiding orphans, a connection to a filtered-out note still counts.
  const raw = ids.length
    ? await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS, {
        ids,
        direction: req.showOrphans === false ? 'both' : 'inside',
      })
    : { notes: [], links: [] }
  return { raw: capped ? { ...raw, notesCapped: true } : raw, searchMatchIds: new Set(ids) }
}

/** Prefer the focus's adjacency when a broad read hit the shared live/unresolved
 * edge budget. A retained focus must not be shown as isolated due to index order. */
function withFocusLinks(raw: LinkGraph, focus: string, around: LinkGraph): LinkGraph {
  const links = [...around.links]
  const unresolved = [...(around.unresolved ?? [])]
  let left = MAX_GRAPH_LINKS - links.length - unresolved.length
  for (const pair of raw.links) {
    if (!left) break
    if (pair[0] === focus || pair[1] === focus) continue
    links.push(pair)
    left--
  }
  for (const pair of raw.unresolved ?? []) {
    if (!left) break
    if (pair[0] === focus) continue
    unresolved.push(pair)
    left--
  }
  const notes = new Map(raw.notes.map((note) => [note.id, note]))
  for (const note of around.notes) notes.set(note.id, note)
  return { ...raw, notes: [...notes.values()], links, unresolved }
}

/** Seek the current ring only. All expansion reads share one edge budget. One
 * final induced read supplies lateral links, reciprocals and unresolved targets
 * from the outer ring in a consistent snapshot, without expanding another hop. */
async function neighborhood(
  storage: StorageAdapter,
  req: LinkGraphRequest,
  focus: string,
  semantic: Promise<SemanticGraphEdge[]>,
): Promise<LinkGraph> {
  const incoming = req.incoming ?? true
  const outgoing = req.outgoing ?? true
  const direction = incoming && outgoing ? 'both' : outgoing ? 'outgoing' : 'incoming'
  const depth = incoming || outgoing ? localGraphDepth(req.depth) : 0
  const scope = req.workspaceBookIds && new Set(req.workspaceBookIds)
  const ids = new Set([focus])
  let frontier = [focus]
  let left = MAX_GRAPH_LINKS
  let capped = false
  let first: LinkGraph | undefined
  for (let hop = 0; hop < depth; hop++) {
    if (!left) {
      capped = true
      break
    }
    const step = await storage.listLinkGraph(TEMPLATES_BOOK_ID, left, { ids: frontier, direction })
    first ??= step
    left -= step.links.length + (step.unresolved?.length ?? 0)
    const next: string[] = []
    for (const note of step.notes) {
      if (ids.has(note.id) || (scope && (!note.bookId || !scope.has(note.bookId)))) continue
      if (ids.size === MAX_GRAPH_NOTES) {
        capped = true
        break
      }
      ids.add(note.id)
      next.push(note.id)
    }
    if (step.linksCapped || step.notesCapped) capped = true
    if (!next.length || capped) break
    frontier = next
  }
  for (const { source, target } of await semantic) {
    const peer = source === focus ? target : target === focus ? source : undefined
    if (!peer || ids.has(peer)) continue
    if (ids.size === MAX_GRAPH_NOTES) {
      capped = true
      break
    }
    ids.add(peer)
  }
  if (
    first &&
    !capped &&
    (ids.size === 1 || (depth === 1 && !req.showSemantic && req.neighborLinks === false))
  )
    return first
  const raw = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS, {
    ids: [...ids],
    direction: 'inside',
  })
  if (capped) raw.notesCapped = true
  // If even the induced graph is too dense, retain the live center paths
  // before lateral edges. Do not restore notes missing from the final snapshot.
  if (raw.linksCapped && first) {
    const live = new Set(raw.notes.map((n) => n.id))
    return withFocusLinks(raw, focus, {
      notes: [],
      links: first.links.filter(([s, t]) => live.has(s) && live.has(t)),
      unresolved: first.unresolved?.filter(([s]) => live.has(s)) ?? [],
    })
  }
  return raw
}

type Summaries = (ids: readonly string[]) => Promise<NoteSummary[]>

async function readGraph(
  storage: StorageAdapter,
  req: LinkGraphRequest,
  metadata: Promise<[BookRecord[], TagRecord[]]>,
  semantic: Promise<SemanticGraphEdge[]>,
  summaries: Summaries,
): Promise<{ raw: LinkGraph; searchMatchIds?: ReadonlySet<string> }> {
  if (req.focus && !req.query?.trim()) {
    return { raw: await neighborhood(storage, req, req.focus, semantic) }
  }
  if (req.query?.trim() || req.workspaceBookIds) {
    const [books, tags] = await metadata
    return filteredGraph(storage, req, books, tags)
  }
  let raw = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS)
  const focus = req.retainFocus
  if (focus && (raw.linksCapped || (raw.notesCapped && !raw.notes.some((n) => n.id === focus)))) {
    const around = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS, {
      ids: [focus],
      direction: 'both',
    })
    raw = withFocusLinks(raw, focus, around)
  }
  if (raw.notesCapped && req.showSemantic) {
    const known = new Set(raw.notes.map((n) => n.id))
    const missing = new Set<string>()
    for (const { source, target } of await semantic) {
      if (!known.has(source)) missing.add(source)
      if (!known.has(target)) missing.add(target)
    }
    if (missing.size) {
      const extra = (await summaries([...missing])).filter((n) => n.bookId !== TEMPLATES_BOOK_ID)
      raw = { ...raw, notes: [...raw.notes, ...extra] }
    }
  }
  return { raw }
}

export async function loadGraphSnapshot(
  storage: StorageAdapter,
  req: LinkGraphRequest,
  summaries: Summaries,
  layout: GraphLayoutCache,
) {
  const { focus } = req
  // Empty book IDs mean no workspace access. The native semantic API
  // interprets an omitted book list as the whole library.
  if (req.workspaceBookIds?.every((id) => id === TEMPLATES_BOOK_ID)) {
    return createGraphSnapshot({ notes: [], links: [] })
  }
  const metadata = Promise.all([storage.listBooks(), storage.listTags()])
  const semantic =
    req.showSemantic && storage.semanticGraphEdges
      ? storage
          .semanticGraphEdges({
            excludeBookId: TEMPLATES_BOOK_ID,
            ...(focus !== undefined ? { focus } : {}),
            ...(req.workspaceBookIds && req.workspaceBookIds.length > 0
              ? { bookIds: req.workspaceBookIds }
              : {}),
            minScore: focus !== undefined ? LOCAL_SEMANTIC_MIN_SCORE : GLOBAL_SEMANTIC_MIN_SCORE,
            topK: focus !== undefined ? LOCAL_SEMANTIC_TOP_K : GLOBAL_SEMANTIC_TOP_K,
            limit: MAX_SEMANTIC_GRAPH_EDGES,
          })
          .catch(() => [])
      : Promise.resolve([])
  const [{ raw, searchMatchIds }, [books, tags], semanticEdges] = await Promise.all([
    readGraph(storage, req, metadata, semantic, summaries),
    metadata,
    semantic,
  ])
  return createGraphSnapshot(
    raw,
    {
      books,
      tags,
      semanticEdges,
      searchMatchIds,
    },
    layout,
  )
}
