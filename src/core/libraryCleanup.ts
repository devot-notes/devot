import { MAX_GRAPH_LINKS, MAX_GRAPH_NOTES } from './graph'
import { receiveStored, type Clock } from './hlc'
import type { NoteSummary, StorageAdapter, TagRecord } from './storage'
import { inTagTurn } from './tagTurns'
import { TEMPLATES_BOOK_ID } from './templatesBook'

export async function scanLinks(
  storage: Pick<StorageAdapter, 'listLinkGraph'>,
  ids: string[],
  cancelled = () => false,
) {
  const isolated: string[] = []
  const missing: [string, string][] = []
  let partial = false
  for (let at = 0; at < ids.length; at += MAX_GRAPH_NOTES) {
    if (cancelled()) return { isolated: [], missing: [], partial: true }
    const page = ids.slice(at, at + MAX_GRAPH_NOTES)
    const graph = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS, {
      ids: page,
      direction: 'both',
    })
    const disconnected = new Set(page)
    for (const [from, to] of graph.links) {
      disconnected.delete(from)
      disconnected.delete(to)
    }
    const sources = new Set(page)
    for (const pair of graph.unresolved ?? []) {
      if (sources.has(pair[0])) missing.push(pair)
      disconnected.delete(pair[0])
    }
    if (graph.linksCapped || graph.notesCapped) partial = true
    else isolated.push(...disconnected)
  }
  return { isolated, missing, partial }
}

export async function matchingBodies(
  storage: Pick<StorageAdapter, 'getBodies'>,
  ids: string[],
  cancelled = () => false,
) {
  const groups = new Map<string, string[]>()
  const encoder = new TextEncoder()
  for (let at = 0; at < ids.length; at += 8) {
    if (cancelled()) return []
    for (const { id, bodyMd } of await storage.getBodies(ids.slice(at, at + 8))) {
      if (!bodyMd.trim()) continue
      const digest = await crypto.subtle.digest('SHA-256', encoder.encode(bodyMd))
      const key = String.fromCharCode(...new Uint8Array(digest))
      const group = groups.get(key)
      if (group) group.push(id)
      else groups.set(key, [id])
    }
  }
  return [...groups.values()].filter((group) => group.length > 1)
}

export type MembershipChange = Pick<NoteSummary, 'id' | 'bodyVersion' | 'bookId'> &
  Pick<TagRecord, 'nameHlc'> & {
    tagId: string
    present: boolean
    expected?: string
  }

export function changeMembership(
  { storage, clock }: { storage: StorageAdapter; clock: Clock },
  change: MembershipChange,
) {
  const { id, tagId, present } = change
  return inTagTurn(storage, async () => {
    const [[note], tags, previous] = await Promise.all([
      storage.getSummaries([id]),
      storage.listTags(),
      storage.getNoteTag(id, tagId),
    ])
    if (
      !note ||
      note.bookId === TEMPLATES_BOOK_ID ||
      note.bodyVersion !== change.bodyVersion ||
      note.bookId !== change.bookId ||
      !tags.some((tag) => tag.id === tagId && tag.nameHlc === change.nameHlc) ||
      (previous?.present ?? false) === present ||
      (change.expected !== undefined && change.expected !== previous?.hlc)
    )
      throw new Error('E_BATCH_INVALID')
    receiveStored(clock, [previous?.hlc])
    const hlc = clock.tick()
    await storage.putNoteTag({ noteId: id, tagId, present, hlc })
    return hlc
  })
}
