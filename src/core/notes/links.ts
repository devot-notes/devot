import { frontMatterEnd, headline, listExcerpt, taskProgress } from '../extract'
import type { createGraphSnapshot, GraphLayoutCache } from '../graph'
import { findBacklinks, linkContext, linkText, noteLinks, noteUri } from '../links'
import { findMention, mentionable, mentionPreview } from '../mentions'
import type { NoteLinkTarget } from '../preview/registry'
import { excludeTemplates, SEARCH_LIMIT } from '../search'
import { MAX_BODY_IDS, type NoteSummary } from '../storage'
import { TEMPLATES_BOOK_ID } from '../templatesBook'
import { BODY } from './body'
import type { NoteContext } from './context'
import type { Kernel } from './kernel'
import { graphRepairMethods } from './graphRepair'
import type { GraphLinkReview, MentionCheck, NoteService } from './types'

// One `getSummaries` read.
const MAX_LINK_TARGETS = MAX_BODY_IDS

/** An embedded note shows this much of its body at most. */
export const MAX_EMBED_CHARS = 10_000

/** The body an embed shows: without front matter, cut at the last line break within MAX_EMBED_CHARS. */
export function embeddedBody(bodyMd: string): { markdown: string; clipped: boolean } {
  const body = bodyMd.slice(frontMatterEnd(bodyMd)).replace(/^\n+/, '')
  if (body.length <= MAX_EMBED_CHARS) return { markdown: body, clipped: false }
  const cut = body.lastIndexOf('\n', MAX_EMBED_CHARS)
  return { markdown: body.slice(0, cut > 0 ? cut : MAX_EMBED_CHARS), clipped: true }
}

/** Unlinked mentions listed for one note at most. */
export const MAX_MENTIONS = 50
const MENTION_BATCH = 25

export type NoteMention = NoteSummary & ReturnType<typeof mentionPreview> & { check: MentionCheck }

export function linkMethods(
  ctx: NoteContext,
  k: Kernel,
): Pick<
  NoteService,
  | 'backlinks'
  | 'reviewGraphLink'
  | 'appendGraphLink'
  | 'undoGraphLink'
  | 'compareGraphNotes'
  | 'linkSource'
  | 'missingLinkSource'
  | 'repairGraphLink'
  | 'undoGraphRepair'
  | 'linkTargets'
  | 'summaries'
  | 'mentions'
  | 'linkMention'
  | 'undoMention'
  | 'graphRoute'
  | 'linkGraph'
  | 'releaseGraphSnapshot'
> {
  const { storage, live } = ctx
  const { bodies, summaries, using } = k.memory
  const { saveAll } = k.saving
  const { settled } = k.versions
  let lastLink:
    | {
        sourceId: string
        targetId: string
        version: number
        at: number
        original: string
        link: string
      }
    | undefined

  const liveTitle = (id: string) => {
    const note = live.get(id)
    if (!note) return undefined
    return note.record.title.trim() || headline(note.doc.getText(BODY).toString())
  }
  const storedTitle = async (target: NoteSummary | undefined) => {
    if (!target) return ''
    return (
      target.title.trim() ||
      headline((await storage.getHeads([target.id], 'preview'))[0]?.head ?? '')
    )
  }

  type Snapshot = {
    key: string
    layout: GraphLayoutCache
    render?: ReturnType<typeof createGraphSnapshot>
  }
  const snapshots = new Map<number | undefined, Snapshot>()

  // Both graph reads use the stored link index. Even an intermediate note can change a route.
  const saveGraphEdits = async () => {
    const failed = (await saveAll()).find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  }

  const graphPair = async (from: string, to: string, scope?: readonly string[]) => {
    if (from === to) return null
    const pair = await summaries([from, to])
    const source = pair.find((n) => n.id === from)
    const target = pair.find((n) => n.id === to)
    if (
      !source ||
      !target ||
      pair.some(
        (n) =>
          n.bookId === TEMPLATES_BOOK_ID || (scope && (!n.bookId || !scope.includes(n.bookId))),
      )
    )
      return null
    return [source, target] as const
  }
  let lastGraphLink:
    | { sourceId: string; targetId: string; version: number; at: number; addition: string }
    | undefined
  const reviewGraphLink = async (
    sourceId: string,
    targetId: string,
    scope?: readonly string[],
  ): Promise<GraphLinkReview | null> => {
    const pair = await graphPair(sourceId, targetId, scope)
    if (!pair) return null
    const [from, to] = pair
    const [[row], source, target, { graphAddition }] = await Promise.all([
      bodies([sourceId]),
      storedTitle(from),
      storedTitle(to),
      import('./graphLink'),
    ])
    if (
      !row ||
      (liveTitle(targetId) ?? target) !== target ||
      (liveTitle(sourceId) ?? source) !== source
    )
      return null
    const change = graphAddition(row.bodyMd, targetId, target)
    if (!change) return null
    return {
      sourceId,
      targetId,
      version: from.bodyVersion,
      targetVersion: to.bodyVersion,
      targetTitle: to.title,
      targetBookId: to.bookId,
      source,
      target,
      ...change,
    }
  }
  return {
    ...graphRepairMethods(ctx, k),
    reviewGraphLink,
    async appendGraphLink(expected, scope) {
      const { sourceId, targetId, version } = expected
      return using(sourceId, async (note) => {
        const current = await reviewGraphLink(sourceId, targetId, scope)
        if (
          !current ||
          current.version !== version ||
          current.targetVersion !== expected.targetVersion ||
          current.source !== expected.source ||
          current.target !== expected.target ||
          current.addition !== expected.addition ||
          current.tail !== expected.tail
        )
          throw new Error('E_GRAPH_LINK_CHANGED')
        const at = note.doc.getText(BODY).length
        const { targetVersion, targetTitle, targetBookId } = current
        const update = await k.saving.spliceReviewed(note, version, at, '', current.addition, {
          targetId,
          targetVersion,
          targetTitle,
          targetBookId,
        })
        lastGraphLink = { sourceId, targetId, version, at, addition: current.addition }
        await settled()
        return update
      })
    },
    async undoGraphLink(sourceId, targetId, version) {
      return using(sourceId, async (note) => {
        const action = lastGraphLink
        if (
          !action ||
          action.sourceId !== sourceId ||
          action.targetId !== targetId ||
          action.version !== version
        )
          throw new Error('E_GRAPH_LINK_CHANGED')
        const [source] = await summaries([sourceId])
        if (source?.bodyVersion !== version + 1 || source.bookId === TEMPLATES_BOOK_ID)
          throw new Error('E_GRAPH_LINK_CHANGED')
        const update = await k.saving.spliceReviewed(
          note,
          version + 1,
          action.at,
          action.addition,
          '',
        )
        if (lastGraphLink === action) lastGraphLink = undefined
        await settled()
        return update
      })
    },
    async compareGraphNotes(from, to, scope) {
      const pair = await graphPair(from, to, scope)
      if (!pair) return null
      const heads = await storage.getHeads([from, to], 'preview')
      if (!pair.every((n) => heads.some((h) => h.id === n.id))) return null
      return pair.map(({ id, title }) => {
        const head = heads.find((h) => h.id === id)!.head
        return { id, title: title.trim() || headline(head), excerpt: listExcerpt(head, title) }
      })
    },
    async linkSource(noteId, targetId, workspaceBookIds) {
      const pair = await graphPair(noteId, targetId, workspaceBookIds)
      if (!pair) return null
      const [source] = pair
      const [body] = await bodies([noteId])
      const hit = body && linkContext(body.bodyMd, targetId)
      return hit
        ? { ...hit, noteId, targetId, bookId: source.bookId, bodyVersion: source.bodyVersion }
        : null
    },
    backlinks: (id) => findBacklinks(storage, id),

    async graphRoute(...args) {
      const [{ graphRoute }] = await Promise.all([import('./graphRoute'), saveGraphEdits()])
      return graphRoute(storage, ...args)
    },
    async linkGraph(options) {
      const req = typeof options === 'string' ? { focus: options } : (options ?? {})
      const focus = req.focus
      const wantSemantic = Boolean(req.showSemantic && storage.semanticGraphEdges)
      const snapshotKey = JSON.stringify([
        focus,
        req.retainFocus,
        req.workspaceBookIds?.toSorted(),
        wantSemantic,
        req.query?.trim(),
        // Only scoped reads change direction when hiding orphans.
        req.query?.trim() || req.workspaceBookIds ? (req.showOrphans ?? true) : undefined,
        req.depth,
        req.incoming,
        req.outgoing,
        req.neighborLinks,
      ])

      const cached = snapshots.get(req.snapshotOwner)
      if (req.reuseSnapshot && cached?.render && cached.key === snapshotKey) {
        return cached.render(req)
      }

      // Install a new slot before awaiting. A superseded or closed read
      // can finish for its caller but cannot replace another graph's slot.
      const slot: Snapshot = {
        key: snapshotKey,
        layout: cached?.render && cached.key === snapshotKey ? cached.layout : {},
      }
      snapshots.set(req.snapshotOwner, slot)
      const [{ loadGraphSnapshot }] = await Promise.all([import('./graphRead'), saveGraphEdits()])

      const render = await loadGraphSnapshot(storage, req, summaries, slot.layout)
      slot.render = render
      return render(req)
    },

    releaseGraphSnapshot(owner) {
      snapshots.delete(owner)
    },

    async mentions(id) {
      const title = liveTitle(id) ?? (await storedTitle((await summaries([id]))[0]))
      if (!mentionable(title)) return []
      await saveAll()
      const query = excludeTemplates({
        text: [{ field: 'body', value: title, negate: false }],
        sets: [],
        pinned: null,
      })
      const hits = (await storage.searchNotes(query, SEARCH_LIMIT)).filter((hit) => hit.id !== id)
      const found: NoteMention[] = []
      // Discard one batch before bringing the next large set of bodies into the worker.
      for (let start = 0; start < hits.length; start += MENTION_BATCH) {
        const batch = hits.slice(start, start + MENTION_BATCH)
        const bodyOf = new Map(
          (await bodies(batch.map((hit) => hit.id))).map((b) => [b.id, b.bodyMd]),
        )
        for (const hit of batch) {
          const body = bodyOf.get(hit.id)
          if (body === undefined || noteLinks(body).includes(id)) continue
          const mention = findMention(body, title)
          if (!mention) continue
          const { excerpt: _searched, ...summary } = hit
          found.push({
            ...summary,
            ...mentionPreview(body, mention),
            check: { targetId: id, bodyVersion: hit.bodyVersion, at: mention.from, title },
          })
          if (found.length === MAX_MENTIONS) return found
        }
      }
      return found
    },

    async linkMention(sourceId, targetId, expected) {
      if (sourceId === targetId) throw new Error('E_MENTION_NOT_FOUND')
      return using(sourceId, async (note) => {
        if (!expected) await k.saving.save(note)
        const pair = await summaries([sourceId, targetId])
        const source = pair.find((n) => n.id === sourceId)
        const target = pair.find((n) => n.id === targetId)
        const title = await storedTitle(target)
        if (
          !source ||
          !target ||
          !title ||
          pair.some((n) => n.bookId === TEMPLATES_BOOK_ID) ||
          (expected &&
            (targetId !== expected.targetId ||
              source.bodyVersion !== expected.bodyVersion ||
              title !== expected.title)) ||
          (liveTitle(targetId) ?? title) !== title
        )
          throw new Error('E_MENTION_CHANGED')
        const body = note.doc.getText(BODY).toString()
        const mention = noteLinks(body).includes(targetId) ? null : findMention(body, title)
        if (!mention) throw new Error('E_MENTION_NOT_FOUND')
        if (expected && mention.from !== expected.at) throw new Error('E_MENTION_CHANGED')
        // The undo entry must not retain the source text through a substring.
        const original = structuredClone([body.slice(mention.from, mention.to)])[0]!
        const link = `[${linkText(original)}](${noteUri(targetId)})`
        const version = source.bodyVersion
        const update = await k.saving.spliceReviewed(note, version, mention.from, original, link, {
          targetId,
          targetVersion: target.bodyVersion,
          targetTitle: target.title,
          targetBookId: target.bookId,
        })
        lastLink = { sourceId, targetId, version, at: mention.from, original, link }
        await settled()
        return update
      })
    },

    async undoMention(sourceId, targetId, previousVersion) {
      return using(sourceId, async (note) => {
        const action = lastLink
        if (
          !action ||
          action.sourceId !== sourceId ||
          action.targetId !== targetId ||
          action.version !== previousVersion
        )
          throw new Error('E_MENTION_CHANGED')
        const [stored] = await summaries([sourceId])
        if (stored?.bodyVersion !== previousVersion + 1 || stored.bookId === TEMPLATES_BOOK_ID)
          throw new Error('E_MENTION_CHANGED')
        const update = await k.saving.spliceReviewed(
          note,
          previousVersion + 1,
          action.at,
          action.link,
          action.original,
        )
        if (lastLink === action) lastLink = undefined
        await settled()
        return update
      })
    },

    summaries,

    async linkTargets(ids, embeds = []) {
      const want = new Set(ids.slice(0, MAX_LINK_TARGETS))
      const embedded = new Set(embeds.filter((id) => want.has(id)))
      if (want.size === 0) return {}
      const [targets, tags] = await Promise.all([
        storage.getSummaries([...want]),
        storage.listTags(),
      ])
      const tagById = new Map(tags.filter((t) => t.deletedAt === null).map((t) => [t.id, t]))
      // Batched, and from memory where it is held: only the Markdown is needed, not each full record.
      const bodiesById = new Map(
        (await bodies(targets.map((summary) => summary.id))).map((body) => [body.id, body.bodyMd]),
      )
      const found: Record<string, NoteLinkTarget> = {}
      await Promise.all(
        targets.map((summary) => {
          const note = live.get(summary.id)
          const bodyMd = bodiesById.get(summary.id) ?? ''
          const title = note ? note.record.title : summary.title
          found[summary.id] = {
            title: title || headline(bodyMd),
            status: note ? note.record.status : summary.status,
            tasks: taskProgress(bodyMd),
            tags: summary.tagIds
              .flatMap((tagId) => {
                const tag = tagById.get(tagId)
                return tag ? [{ name: tag.name, color: tag.color }] : []
              })
              .sort((a, b) => a.name.localeCompare(b.name)),
            ...(embedded.has(summary.id) ? { embed: embeddedBody(bodyMd) } : {}),
          }
        }),
      )
      return found
    },
  }
}
