import { frontMatterEnd, headline, taskProgress } from '../extract'
import {
  GLOBAL_SEMANTIC_MIN_SCORE,
  GLOBAL_SEMANTIC_TOP_K,
  linkGraphView,
  LOCAL_SEMANTIC_MIN_SCORE,
  LOCAL_SEMANTIC_TOP_K,
  MAX_GRAPH_LINKS,
  MAX_GRAPH_NOTES,
  MAX_SEMANTIC_GRAPH_EDGES,
} from '../graph'
import { findBacklinks, linkText, noteLinks, noteUri } from '../links'
import { findMention, mentionable, mentionExcerpt } from '../mentions'
import type { NoteLinkTarget } from '../preview/registry'
import { excludeTemplates, parseSearch, resolveSearch, SEARCH_LIMIT } from '../search'
import {
  MAX_BODY_IDS,
  type BookRecord,
  type LinkGraph,
  type NoteSummary,
  type SemanticGraphEdge,
  type TagRecord,
} from '../storage'
import { TEMPLATES_BOOK_ID } from '../templatesBook'
import { BODY } from './body'
import type { NoteContext } from './context'
import type { Kernel } from './kernel'
import type { NoteService } from './types'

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

export type NoteMention = NoteSummary & { excerpt: string }

export function linkMethods(
  ctx: NoteContext,
  k: Kernel,
): Pick<
  NoteService,
  'backlinks' | 'linkTargets' | 'summaries' | 'mentions' | 'linkMention' | 'linkGraph'
> {
  const { storage, live } = ctx
  const { bodies, summaries, using } = k.memory
  const { saveAll } = k.saving
  const { takeVersion, settled } = k.versions
  const { collected, replaceBody } = k.edits

  const titleOf = async (id: string): Promise<string> => {
    const note = live.get(id)
    if (note) return note.record.title
    return (await storage.getSummaries([id]))[0]?.title ?? ''
  }

  let cachedSnapshot:
    | {
        key: string
        raw: LinkGraph
        books: BookRecord[]
        tags: TagRecord[]
        focusTitle: string | undefined
        semanticEdges: SemanticGraphEdge[]
        searchMatchIds: ReadonlySet<string> | undefined
      }
    | undefined

  return {
    backlinks: (id) => findBacklinks(storage, id),

    async linkGraph(options) {
      const req = typeof options === 'string' ? { focus: options } : (options ?? {})
      const focus = req.focus
      const activeFocus = focus ?? req.retainFocus
      const wantSemantic = Boolean(req.showSemantic && storage.semanticGraphEdges)
      const wsKey = req.workspaceBookIds ? [...req.workspaceBookIds].sort().join(',') : ''
      const snapshotKey = `${focus ?? ''}\0${req.retainFocus ?? ''}\0${wsKey}\0${wantSemantic ? '1' : '0'}\0${req.query?.trim() ?? ''}`

      if (req.reuseSnapshot && cachedSnapshot && cachedSnapshot.key === snapshotKey) {
        return linkGraphView(cachedSnapshot.raw, {
          ...req,
          ...(cachedSnapshot.focusTitle !== undefined
            ? { focusTitle: cachedSnapshot.focusTitle }
            : {}),
          ...(cachedSnapshot.searchMatchIds !== undefined
            ? { searchMatchIds: cachedSnapshot.searchMatchIds }
            : {}),
          books: cachedSnapshot.books,
          tags: cachedSnapshot.tags,
          semanticEdges: cachedSnapshot.semanticEdges,
        })
      }

      const settledSaves = await saveAll()
      const failedSave = settledSaves.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      )
      if (failedSave) throw failedSave.reason

      const [raw, books, tags, focusTitle, semanticEdges] = await Promise.all([
        storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS),
        storage.listBooks(),
        storage.listTags(),
        activeFocus === undefined ? undefined : titleOf(activeFocus),
        wantSemantic && storage.semanticGraphEdges
          ? storage
              .semanticGraphEdges({
                excludeBookId: TEMPLATES_BOOK_ID,
                ...(focus !== undefined ? { focus } : {}),
                ...(req.workspaceBookIds && req.workspaceBookIds.length > 0
                  ? { bookIds: req.workspaceBookIds }
                  : {}),
                minScore:
                  focus !== undefined ? LOCAL_SEMANTIC_MIN_SCORE : GLOBAL_SEMANTIC_MIN_SCORE,
                topK: focus !== undefined ? LOCAL_SEMANTIC_TOP_K : GLOBAL_SEMANTIC_TOP_K,
                limit: MAX_SEMANTIC_GRAPH_EDGES,
              })
              .catch(() => [])
          : [],
      ])

      // When a graph filter includes text or body: clauses, evaluate against the full-text index so
      // graph filtering matches library search (e.g. body: clauses search note bodies, not titles).
      let searchMatchIds: ReadonlySet<string> | undefined
      if (req.query?.trim()) {
        const clauses = parseSearch(req.query)
        const liveBooks = books.filter((b) => b.deletedAt === null)
        const liveTags = tags.filter((t) => t.deletedAt === null)
        // `book:` and `bookId:` never name Templates.
        const resolved = resolveSearch(clauses, {
          books: liveBooks,
          tags: liveTags,
          nameable: liveBooks.filter((b) => b.id !== TEMPLATES_BOOK_ID),
        })
        if (resolved === null) {
          searchMatchIds = new Set<string>()
        } else if (resolved.text.length > 0) {
          // Scope to the workspace before the limit, so notes outside it never displace matches inside.
          const scopeIds = (req.workspaceBookIds ?? []).filter((id) => id !== TEMPLATES_BOOK_ID)
          if (req.workspaceBookIds && req.workspaceBookIds.length > 0 && scopeIds.length === 0) {
            searchMatchIds = new Set<string>()
          } else {
            const scoped =
              scopeIds.length > 0
                ? {
                    ...resolved,
                    sets: [
                      ...resolved.sets,
                      { kind: 'book' as const, ids: scopeIds, negate: false },
                    ],
                  }
                : resolved
            const query = excludeTemplates(scoped)
            const ids = storage.searchGraphNoteIds
              ? await storage.searchGraphNoteIds(query, MAX_GRAPH_NOTES)
              : (await storage.searchNotes(query, SEARCH_LIMIT)).map((h) => h.id)
            searchMatchIds = new Set(ids)
          }
        }
      }

      cachedSnapshot = {
        key: snapshotKey,
        raw,
        books,
        tags,
        focusTitle,
        semanticEdges,
        searchMatchIds,
      }

      return linkGraphView(raw, {
        ...req,
        ...(focusTitle !== undefined ? { focusTitle } : {}),
        ...(searchMatchIds !== undefined ? { searchMatchIds } : {}),
        books,
        tags,
        semanticEdges,
      })
    },

    async mentions(id) {
      const title = (await titleOf(id)).trim()
      if (!mentionable(title)) return []
      await saveAll()
      const query = excludeTemplates({
        text: [{ field: 'body', value: title, negate: false }],
        sets: [],
        pinned: null,
      })
      const hits = (await storage.searchNotes(query, SEARCH_LIMIT)).filter((hit) => hit.id !== id)
      const bodyOf = new Map((await bodies(hits.map((hit) => hit.id))).map((b) => [b.id, b.bodyMd]))
      const found: NoteMention[] = []
      for (const hit of hits) {
        const body = bodyOf.get(hit.id)
        if (body === undefined || noteLinks(body).includes(id)) continue
        const mention = findMention(body, title)
        if (!mention) continue
        const { excerpt: _searched, ...summary } = hit
        found.push({ ...summary, excerpt: mentionExcerpt(body, mention) })
        if (found.length === MAX_MENTIONS) break
      }
      return found
    },

    async linkMention(sourceId, targetId) {
      const title = (await titleOf(targetId)).trim()
      return using(sourceId, async (note) => {
        const body = note.doc.getText(BODY).toString()
        const mention = noteLinks(body).includes(targetId) ? null : findMention(body, title)
        if (!mention) throw new Error('E_MENTION_NOT_FOUND')
        const shown = body.slice(mention.from, mention.to)
        const link = `[${linkText(shown)}](${noteUri(targetId)})`
        takeVersion(note)
        const update = collected(note, () =>
          replaceBody(note, body.slice(0, mention.from) + link + body.slice(mention.to)),
        )
        takeVersion(note)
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
