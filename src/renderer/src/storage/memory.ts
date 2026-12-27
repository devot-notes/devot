// StorageAdapter kept in localStorage, for UI tests in a plain browser (the
// UI tests' build, vite.ui-test.config.ts). Never used in the app: its
// builds leave this file out, and the release build fails if one of its
// keys (all `devot.test.*`) is in the bundle (scripts/release/ui.ts). It
// merges records per field by HLC and compares body versions before it
// writes, like the SQLite stores, and refuses the notes the app's note_put
// refuses. It keeps no link index: backlinks read the links in the stored
// bodies (`noteLinks`), as the index holds them. A note a test stored
// without a body version is at version 0.
// A UI test makes note writes fail (a full disk, say) by putting an error
// code in `devot.test.failNoteWrites`, makes writes slow with a number of
// milliseconds in `devot.test.delayNoteWrites` (notes) or
// `devot.test.delayFileWrites` (attachments), or holds them for as long as
// that key is `hold`, makes revision writes fail with
// one in `devot.test.failRevisions`, and the listing of notes (the first load
// of the lists) with one in `devot.test.failList`.
import { matchingRange, rangeExcerpt, rangeGroups } from '../../../core/rangeSearch'
import { matchingTask, taskMatch, taskRowsFromBodies } from '../../../core/taskSearch'
import { isNotebookIcon } from '../../../core/notebookIcons'
import type {
  ActivityRevision,
  AgentWriteSummary,
  BookRecord,
  NoteRecord,
  NoteSummary,
  NoteTagRecord,
  RevisionRecord,
  SavedSearchRecord,
  StorageAdapter,
  TagRecord,
} from '../../../core'
import { fromBase64, toBase64 } from '../../../core/base64'
import { MAX_HEAD_CHARS } from '../../../core/storage'
import { checkUpload, fileUri, type FileMeta } from '../../../core/files'
import { linkPosition, noteLinks } from '../../../core/links'
import { checkNote } from '../../../core/noteLimits'
import { sleep } from '../../../core/sleep'
import { bodyExcerpt, excerptTerms, isRangeField } from '../../../core/search'
import { savedSearchOrder } from '../../../core/savedSearches'
import { checkDrawings, type NoteDrawingsRecord } from '../../../core/plugins/drawings'
import { isTagColor, isTagColorValue } from '../../../core/tags'

const NOTES = 'devot.test.notes'
const BOOKS = 'devot.test.books'
const TAGS = 'devot.test.tags'
const NOTE_TAGS = 'devot.test.noteTags'
const NOTE_DRAWINGS = 'devot.test.noteDrawings'
const SAVED_SEARCHES = 'devot.test.savedSearches'
const FILES = 'devot.test.files'
const REVISIONS = 'devot.test.revisions'
const COMPACTION = 'devot.test.compaction'
const AGENT_WRITES = 'devot.test.agentWrites'
const FAIL_NOTE_WRITES = 'devot.test.failNoteWrites'
const DELAY_NOTE_WRITES = 'devot.test.delayNoteWrites'
const DELAY_FILE_WRITES = 'devot.test.delayFileWrites'
const FAIL_REVISIONS = 'devot.test.failRevisions'
const FAIL_LIST = 'devot.test.failList'
/** Semantic search, off unless a test sets it: the words that mean each query word, as JSON. */
const MEANINGS = 'devot.test.meanings'

async function slowWrite(key: string) {
  while (localStorage.getItem(key) === 'hold') {
    await sleep(10)
  }
  const ms = Number(localStorage.getItem(key))
  if (ms > 0) await sleep(ms)
}

function failWith(key: string) {
  const failure = localStorage.getItem(key)
  if (failure) throw new Error(failure)
}

type StoredFile = FileMeta & { mime: string; base64: string }

export function pdfBytes(id: string) {
  const file = read<StoredFile>(FILES).find((f) => f.id === id && f.mime === 'application/pdf')
  if (!file) throw new Error('E_FILE_NOT_FOUND')
  return fromBase64(file.base64)
}

type Stored = Omit<NoteRecord, 'ydoc' | 'bodyVersion'> & {
  ydoc: number[]
  bodyVersion?: number
  purgedAt?: number
}

type StoredRevision = Omit<RevisionRecord, 'ydoc'> & { ydoc: number[] | null }

const newestFirst = (a: StoredRevision, b: StoredRevision) => b.at - a.at || (a.id < b.id ? 1 : -1)

function read<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as T[]
  } catch {
    return []
  }
}

// Rows read their notes one at a time (excerpts, headlines), and parsing every
// note for each would make a large library's list cost what the app's indexed
// lookup does not. Keyed by the stored text, so any write (a test's too) is seen.
interface CachedNotes {
  raw: string | null
  all: Stored[]
  byId: Map<string, Stored>
  /** Lazily populated lowercased title/body per note for fast repeated searches. */
  lower: Map<string, { title: string; body: string }>
}

let noteIndex: CachedNotes | undefined

function cachedNotes(): CachedNotes {
  const raw = localStorage.getItem(NOTES)
  if (noteIndex?.raw !== raw) {
    const byId = new Map<string, Stored>()
    let all: Stored[] = []
    try {
      all = JSON.parse(raw ?? '[]') as Stored[]
    } catch {}
    for (const n of all) if (!byId.has(n.id)) byId.set(n.id, n)
    noteIndex = { raw, all, byId, lower: new Map() }
  }
  return noteIndex
}

let cachedLive:
  | {
      notesRaw: string | null
      tagsRaw: string | null
      noteTagsRaw: string | null
      list: NoteSummary[]
    }
  | undefined

function liveSummaries(): NoteSummary[] {
  const notesRaw = localStorage.getItem(NOTES)
  const tagsRaw = localStorage.getItem(TAGS)
  const noteTagsRaw = localStorage.getItem(NOTE_TAGS)
  if (
    cachedLive &&
    cachedLive.notesRaw === notesRaw &&
    cachedLive.tagsRaw === tagsRaw &&
    cachedLive.noteTagsRaw === noteTagsRaw
  ) {
    return cachedLive.list
  }
  const tagsByNote = buildNoteTagMap()
  const { all } = cachedNotes()
  const live: Stored[] = []
  for (const n of all) {
    if (n.deletedAt === null) live.push(n)
  }
  live.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1))
  const list = live.map(
    ({ id, title, createdAt, updatedAt, bookId, status, pinned, bodyVersion }) => ({
      id,
      title,
      createdAt,
      updatedAt,
      bookId,
      status,
      pinned,
      tagIds: tagsByNote.get(id) ?? [],
      bodyVersion: bodyVersion ?? 0,
    }),
  )
  cachedLive = { notesRaw, tagsRaw, noteTagsRaw, list }
  return list
}

function storedNote(id: string): Stored | undefined {
  return cachedNotes().byId.get(id)
}

function buildNoteTagMap(): Map<string, string[]> {
  const liveTags = new Set<string>()
  for (const t of read<TagRecord>(TAGS)) {
    if (t.deletedAt === null) liveTags.add(t.id)
  }
  const byNote = new Map<string, string[]>()
  for (const l of read<NoteTagRecord>(NOTE_TAGS)) {
    if (!l.present || !liveTags.has(l.tagId)) continue
    let list = byNote.get(l.noteId)
    if (!list) {
      list = []
      byNote.set(l.noteId, list)
    }
    list.push(l.tagId)
  }
  return byNote
}

function newer<T>(current: T, next: T, field: keyof T, hlc: keyof T): Partial<T> {
  const a = String(current[hlc] ?? '')
  const b = String(next[hlc] ?? '')
  return b > a ? ({ [field]: next[field], [hlc]: next[hlc] } as Partial<T>) : {}
}

function mergeNote(current: Stored | undefined, next: Stored & { bodyVersion: number }): Stored {
  if (!current) return next
  return {
    ...current,
    bodyMd: next.bodyMd,
    ydoc: next.ydoc,
    bodyVersion: next.bodyVersion,
    // Newer hand-set dates are taken as written; else the later update time.
    ...((next.datesHlc ?? '') > (current.datesHlc ?? '')
      ? { createdAt: next.createdAt, updatedAt: next.updatedAt, datesHlc: next.datesHlc ?? '' }
      : { updatedAt: Math.max(current.updatedAt, next.updatedAt) }),
    ...newer(current, next, 'title', 'titleHlc'),
    ...newer(current, next, 'bookId', 'bookHlc'),
    ...newer(current, next, 'status', 'statusHlc'),
    ...newer(current, next, 'pinned', 'pinnedHlc'),
    ...newer(current, next, 'deletedAt', 'deletedHlc'),
  }
}

function mergeTag(current: TagRecord | undefined, next: TagRecord): TagRecord {
  if (!current) return next
  return {
    ...current,
    createdAt: Math.min(current.createdAt, next.createdAt),
    updatedAt: Math.max(current.updatedAt, next.updatedAt),
    ...newer(current, next, 'name', 'nameHlc'),
    ...newer(current, next, 'color', 'colorHlc'),
    ...newer(current, next, 'deletedAt', 'deletedHlc'),
  }
}

function mergeSavedSearch(
  current: SavedSearchRecord | undefined,
  next: SavedSearchRecord,
): SavedSearchRecord {
  if (!current) return next
  const sortKey =
    next.sortKeyHlc > current.sortKeyHlc ||
    (next.sortKeyHlc === current.sortKeyHlc && next.sortKey > current.sortKey)
      ? { sortKey: next.sortKey, sortKeyHlc: next.sortKeyHlc }
      : {}
  return {
    ...current,
    createdAt: Math.min(current.createdAt, next.createdAt),
    updatedAt: Math.max(current.updatedAt, next.updatedAt),
    ...newer(current, next, 'name', 'nameHlc'),
    ...newer(current, next, 'query', 'queryHlc'),
    ...newer(current, next, 'deletedAt', 'deletedHlc'),
    ...sortKey,
  }
}

function mergeBook(current: BookRecord | undefined, next: BookRecord): BookRecord {
  if (!current) return next
  return {
    ...current,
    createdAt: Math.min(current.createdAt, next.createdAt),
    updatedAt: Math.max(current.updatedAt, next.updatedAt),
    ...newer(current, next, 'name', 'nameHlc'),
    ...newer(current, next, 'parentId', 'parentHlc'),
    ...newer(current, next, 'aiAccess', 'aiAccessHlc'),
    // The icon and its colour share one clock.
    ...((next.iconHlc ?? '') > (current.iconHlc ?? '')
      ? { icon: next.icon, iconColor: next.iconColor, iconHlc: next.iconHlc }
      : {}),
    // Equal clocks (keys given to old notebooks): the greater key wins, as in SQL.
    ...(next.sortKeyHlc === current.sortKeyHlc && next.sortKey > current.sortKey
      ? { sortKey: next.sortKey }
      : newer(current, next, 'sortKey', 'sortKeyHlc')),
    ...newer(current, next, 'deletedAt', 'deletedHlc'),
  }
}

function activityRevisions(since: number): ActivityRevision[] {
  const inOrder = read<StoredRevision>(REVISIONS)
    .filter((r) => r.kind === 'body' || r.kind === 'title')
    .sort((a, b) => a.at - b.at || (a.length ?? 0) - (b.length ?? 0) || (a.id < b.id ? -1 : 1))
  const last = new Map<string, { length: number; words: number | null }>()
  const revisions: ActivityRevision[] = []
  for (const r of inOrder) {
    const body = r.kind === 'body'
    const before = body ? last.get(r.noteId) : undefined
    if (body && r.length !== null) last.set(r.noteId, { length: r.length, words: r.words ?? null })
    // A baseline is only the version before the next one (BASELINE).
    if (r.at >= since && !(body && r.value !== null)) {
      revisions.push({
        noteId: r.noteId,
        kind: body ? 'body' : 'title',
        at: r.at,
        length: r.length,
        words: r.words ?? null,
        previous: before?.length ?? null,
        previousWords: before?.words ?? null,
      })
    }
  }
  return revisions
}

/** Raw notes `listLinkGraph` reads at most (`MAX_GRAPH_RAW_NOTES` in src-tauri). */
const MAX_GRAPH_RAW_NOTES = 10_000

export const memoryStorage: StorageAdapter = {
  async listNotes(page) {
    failWith(FAIL_LIST)
    const all = liveSummaries()
    const excludeBookId = page?.excludeBookId
    const filtered = excludeBookId ? all.filter((n) => n.bookId !== excludeBookId) : all
    return page?.limit !== undefined ? filtered.slice(0, page.limit) : filtered
  },
  async getSummaries(ids) {
    const wanted = new Set(ids)
    return (await memoryStorage.listNotes()).filter((n) => wanted.has(n.id))
  },
  async getNote(id, options) {
    const n = storedNote(id)
    if (!n || n.purgedAt !== undefined || (!options?.trashed && n.deletedAt !== null)) return null
    const { purgedAt: _, ...record } = n
    return { ...record, bodyVersion: n.bodyVersion ?? 0, ydoc: new Uint8Array(n.ydoc) }
  },
  async openNote(id) {
    const n = storedNote(id)
    if (!n || n.purgedAt !== undefined || n.deletedAt !== null) return null
    const { purgedAt: _, bodyMd: __, ...opened } = n
    return { ...opened, bodyVersion: n.bodyVersion ?? 0, ydoc: new Uint8Array(n.ydoc) }
  },
  async getBodies(ids) {
    return ids.flatMap((id) => {
      const n = storedNote(id)
      return n && n.purgedAt === undefined ? [{ id, title: n.title, bodyMd: n.bodyMd }] : []
    })
  },
  getTaskRows: (ids, filter, limit, term) =>
    taskRowsFromBodies(memoryStorage, ids, filter, limit, term),
  async getHeads(ids, mode) {
    return ids.flatMap((id) => {
      const n = storedNote(id)
      if (!n || n.purgedAt !== undefined || (mode !== 'preview' && !n.bodyMd.startsWith('---')))
        return []
      const prefix = [...n.bodyMd.slice(0, 2 * MAX_HEAD_CHARS + 1)]
      const head = prefix.slice(0, MAX_HEAD_CHARS).join('')
      const next = prefix[MAX_HEAD_CHARS]
      return [{ id, head, continued: next !== undefined && next !== '\r' && next !== '\n' }]
    })
  },
  async searchNotes(query, limit, offset = 0) {
    let skipped = 0
    const cache = cachedNotes()
    const live = await memoryStorage.listNotes()
    const terms = excerptTerms(query)
    const groups = rangeGroups(query)
    const textChecks = query.text
      .filter((t) => !isRangeField(t.field))
      .map((t) => ({
        field: t.field,
        value: t.value,
        lower: t.value.toLowerCase(),
        negate: t.negate,
      }))
    const found: NoteSummary[] = []
    for (const note of live) {
      if ((query.pinned ?? null) !== null && query.pinned !== note.pinned) continue
      const row = cache.byId.get(note.id)
      const bodyMd = row?.bodyMd ?? ''
      let setsOk = true
      for (const set of query.sets) {
        const matched =
          set.kind === 'book'
            ? note.bookId !== null && set.ids.includes(note.bookId)
            : set.kind === 'tag'
              ? note.tagIds.some((v) => set.ids.includes(v))
              : set.kind === 'link'
                ? noteLinks(bodyMd).some((id) => set.ids.includes(id))
                : set.ids.includes(note.status)
        if (matched === set.negate) {
          setsOk = false
          break
        }
      }
      if (!setsOk) continue
      const title = row?.title ?? ''
      if (
        groups.length > 0 &&
        !groups.every((g) => (matchingRange(bodyMd, g) !== undefined) !== g.exclude)
      ) {
        continue
      }
      let textOk = true
      if (textChecks.length > 0) {
        let lower = cache.lower.get(note.id)
        if (!lower) {
          lower = { title: title.toLowerCase(), body: bodyMd.toLowerCase() }
          cache.lower.set(note.id, lower)
        }
        for (const t of textChecks) {
          const hit =
            t.field === 'title'
              ? lower.title.includes(t.lower)
              : t.field === 'body'
                ? lower.body.includes(t.lower)
                : t.field === 'any'
                  ? lower.title.includes(t.lower) ||
                    lower.body.includes(t.lower) ||
                    (t.lower.includes('\n') && `${lower.title}\n${lower.body}`.includes(t.lower))
                  : matchingTask(bodyMd, t.value, t.field) !== undefined
          if (hit === t.negate) {
            textOk = false
            break
          }
        }
      }
      if (!textOk) continue
      if (skipped++ < offset) continue
      const link = linkPosition(bodyMd, query)
      const match = taskMatch(bodyMd, query)
      const excerpt = match?.excerpt ?? rangeExcerpt(bodyMd, groups) ?? bodyExcerpt(bodyMd, terms)
      found.push({
        ...note,
        ...(link ? { link } : {}),
        ...(match ? { task: match.task } : {}),
        ...(excerpt === undefined ? {} : { excerpt }),
      })
      if (found.length === limit) break
    }
    return found
  },
  async listLinkGraph(excludeBookId, limit, selection) {
    const selected = selection && new Set(selection.ids)
    const direction = selection?.direction
    const allStored = read<Stored>(NOTES)
    const excludedLive = new Set(
      allStored.filter((n) => n.deletedAt === null && n.bookId === excludeBookId).map((n) => n.id),
    )
    const live = new Map(
      allStored
        .filter((n) => n.deletedAt === null && n.bookId !== excludeBookId)
        .map((n) => [n.id, n]),
    )
    const liveTags = new Set(
      read<TagRecord>(TAGS)
        .filter((t) => t.deletedAt === null)
        .map((t) => t.id),
    )
    const noteTagMap = new Map<string, string[]>()
    for (const row of read<NoteTagRecord>(NOTE_TAGS)) {
      if (!row.present || !liveTags.has(row.tagId)) continue
      const list = noteTagMap.get(row.noteId) ?? []
      list.push(row.tagId)
      noteTagMap.set(row.noteId, list)
    }
    const links: [string, string][] = []
    const unresolved: [string, string][] = []
    let seen = 0
    let linksCapped = false
    for (const source of [...live.keys()].sort()) {
      const fromSelected = selected?.has(source)
      if (selected && !fromSelected && (direction === 'inside' || direction === 'outgoing'))
        continue
      for (const target of noteLinks(live.get(source)!.bodyMd)) {
        if (target === source || excludedLive.has(target)) continue
        if (selected) {
          const inbound =
            direction !== 'outgoing' &&
            direction !== 'inside' &&
            selected.has(target) &&
            live.has(target)
          const outbound =
            direction !== 'incoming' &&
            fromSelected &&
            (direction !== 'inside' || selected.has(target) || !live.has(target))
          if (!inbound && !outbound) continue
        }
        if (seen >= limit) {
          linksCapped = true
          break
        }
        seen += 1
        if (live.has(target)) links.push([source, target])
        else unresolved.push([source, target])
      }
      if (linksCapped) break
    }
    const recent = selected
      ? [...live.values()].filter((n) => selected.has(n.id))
      : [...live.values()].sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1))
    // The native raw-note cap, independent of `limit` and of the graph's display cap.
    const notesCapped = recent.length > MAX_GRAPH_RAW_NOTES
    const keptNotes = new Map(recent.slice(0, MAX_GRAPH_RAW_NOTES).map((n) => [n.id, n]))
    for (const [s, t] of links) {
      const sn = live.get(s)
      if (sn && !keptNotes.has(s)) keptNotes.set(s, sn)
      const tn = live.get(t)
      if (tn && !keptNotes.has(t)) keptNotes.set(t, tn)
    }
    // An unresolved link's source is shown; its missing target is not hydrated.
    for (const [s] of unresolved) {
      const sn = live.get(s)
      if (sn && !keptNotes.has(s)) keptNotes.set(s, sn)
    }
    const notes = [...keptNotes.values()]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((n) => ({
        id: n.id,
        title: n.title,
        bookId: n.bookId,
        status: n.status,
        pinned: n.pinned,
        updatedAt: n.updatedAt,
        tagIds: noteTagMap.get(n.id) ?? [],
      }))
    return { notes, links, unresolved, notesCapped, linksCapped }
  },
  searchGraphNoteIds: async (query, limit) =>
    (await memoryStorage.searchNotes(query, limit)).map((n) => n.id),
  async semanticGraphEdges(query) {
    const meanings = localStorage.getItem(MEANINGS)
    if (meanings === null) return []
    const same = JSON.parse(meanings) as Record<string, string[]>
    const allowedBooks = query.bookIds !== undefined ? new Set(query.bookIds) : null
    const live = read<Stored>(NOTES).filter(
      (n) =>
        n.deletedAt === null &&
        n.bookId !== query.excludeBookId &&
        (allowedBooks === null ||
          (query.focus !== undefined && n.id === query.focus) ||
          (n.bookId !== null && allowedBooks.has(n.bookId))),
    )
    const explicit = new Set<string>()
    for (const note of live) {
      for (const target of noteLinks(note.bodyMd)) {
        if (target === note.id) continue
        explicit.add(note.id < target ? `${note.id}\0${target}` : `${target}\0${note.id}`)
      }
    }
    const words = (text: string) => new Set(text.toLowerCase().match(/\p{L}+/gu) ?? [])
    const sets = live.map((n) => {
      const base = words(`${n.title} ${n.bodyMd}`)
      const expanded = new Set(base)
      for (const w of base) {
        for (const syn of same[w] ?? []) expanded.add(syn.toLowerCase())
      }
      return { id: n.id, base, expanded }
    })
    const perNote = new Map<string, { other: string; score: number }[]>()
    for (let i = 0; i < sets.length; i += 1) {
      for (let j = i + 1; j < sets.length; j += 1) {
        const a = sets[i]!
        const b = sets[j]!
        if (query.focus !== undefined && a.id !== query.focus && b.id !== query.focus) continue
        const pair = a.id < b.id ? `${a.id}\0${b.id}` : `${b.id}\0${a.id}`
        if (explicit.has(pair)) continue
        let overlap = 0
        let bridged = false
        for (const w of a.expanded) {
          if (b.expanded.has(w)) {
            overlap += 1
            if (!a.base.has(w) || !b.base.has(w)) bridged = true
          }
        }
        const denom = Math.sqrt(a.expanded.size * b.expanded.size)
        const raw = denom > 0 ? overlap / denom : 0
        const score = bridged ? Math.max(raw, 0.85) : raw
        if (score >= query.minScore) {
          const add = (from: string, other: string) => {
            const list = perNote.get(from) ?? []
            list.push({ other, score })
            perNote.set(from, list)
          }
          if (query.focus !== undefined) {
            add(query.focus, a.id === query.focus ? b.id : a.id)
          } else {
            add(a.id, b.id)
            add(b.id, a.id)
          }
        }
      }
    }
    const bestByPair = new Map<string, { source: string; target: string; score: number }>()
    for (const [id, list] of perNote) {
      list.sort((a, b) => b.score - a.score || (a.other < b.other ? -1 : 1))
      for (const item of list.slice(0, query.topK)) {
        const [source, target] = id < item.other ? [id, item.other] : [item.other, id]
        const key = `${source}\0${target}`
        const prev = bestByPair.get(key)
        if (!prev || item.score > prev.score)
          bestByPair.set(key, { source, target, score: item.score })
      }
    }
    return [...bestByPair.values()]
      .sort((a, b) => b.score - a.score || (a.source < b.source ? -1 : 1))
      .slice(0, query.limit)
  },
  async semanticSearch(query) {
    const meanings = localStorage.getItem(MEANINGS)
    if (meanings === null) throw new Error('E_SEMANTIC_UNAVAILABLE')
    const same = JSON.parse(meanings) as Record<string, string[]>
    const words = (text: string) => new Set(text.toLowerCase().match(/\p{L}+/gu) ?? [])
    const asked = [...words(query.text)]
    const shown = await memoryStorage.searchNotes(query.filter, 200)
    const bodies = new Map(
      (await memoryStorage.getBodies(shown.map((n) => n.id))).map((b) => [b.id, b]),
    )
    return shown
      .map(({ excerpt: _excerpt, ...note }) => {
        const body = bodies.get(note.id)?.bodyMd ?? ''
        const has = words(`${note.title} ${body}`)
        const met = asked.filter((w) => has.has(w) || (same[w] ?? []).some((s) => has.has(s)))
        return {
          ...note,
          score: met.length / Math.max(1, asked.length),
          excerpt: body.slice(0, 160),
        }
      })
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, query.limit)
  },
  async semanticStatus() {
    return localStorage.getItem(MEANINGS) === null
      ? { state: 'unavailable' }
      : { state: 'ready', notes: 0 }
  },
  async listBacklinks(id, excludeBookId, limit) {
    const stored = new Map(read<Stored>(NOTES).map((n) => [n.id, n]))
    return (await memoryStorage.listNotes())
      .filter(
        (note) =>
          note.id !== id &&
          note.bookId !== excludeBookId &&
          noteLinks(stored.get(note.id)?.bodyMd ?? '').includes(id),
      )
      .slice(0, limit)
  },
  async putFile(meta, data) {
    const mime = checkUpload(meta, data)
    await slowWrite(DELAY_FILE_WRITES)
    const live = read<Stored>(NOTES).some((n) => n.id === meta.noteId && n.deletedAt === null)
    if (!live) throw new Error('E_NOTE_NOT_FOUND')
    const base64 = toBase64(data)
    localStorage.setItem(
      FILES,
      JSON.stringify([...read<StoredFile>(FILES), { ...meta, mime, base64 }]),
    )
  },
  async copyFiles(noteId, copies) {
    const live = read<Stored>(NOTES).some((n) => n.id === noteId && n.deletedAt === null)
    if (!live) throw new Error('E_NOTE_NOT_FOUND')
    const files = read<StoredFile>(FILES)
    const made = copies.flatMap(({ from, to }) => {
      const file = files.find((f) => f.id === from)
      return file ? [{ ...file, id: to, noteId }] : []
    })
    localStorage.setItem(FILES, JSON.stringify([...files, ...made]))
  },
  async listTrash() {
    return read<Stored>(NOTES)
      .filter((n) => n.deletedAt !== null && n.purgedAt === undefined)
      .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
      .map((n) => ({ id: n.id, title: n.title, deletedAt: n.deletedAt ?? 0, bookId: n.bookId }))
  },
  async purgeNote(id, at, hlc) {
    const all = read<Stored>(NOTES)
    const found = all.find((n) => n.id === id && n.purgedAt === undefined)
    if (found && found.deletedAt === null && (found.title !== '' || found.bodyMd !== ''))
      throw new Error('E_NOTE_NOT_TRASHED')
    const next = all.map((n) =>
      n.id === id && n.purgedAt === undefined
        ? {
            ...n,
            title: '',
            bodyMd: '',
            ydoc: [],
            deletedAt: n.deletedAt ?? at,
            deletedHlc: hlc,
            purgedAt: at,
          }
        : n,
    )
    localStorage.setItem(NOTES, JSON.stringify(next))
    const links = read<NoteTagRecord>(NOTE_TAGS).filter((l) => l.noteId !== id)
    localStorage.setItem(NOTE_TAGS, JSON.stringify(links))
    const drawings = read<NoteDrawingsRecord>(NOTE_DRAWINGS).filter((d) => d.noteId !== id)
    localStorage.setItem(NOTE_DRAWINGS, JSON.stringify(drawings))
    const writes = read<AgentWriteSummary>(AGENT_WRITES).filter((w) => w.noteId !== id)
    localStorage.setItem(AGENT_WRITES, JSON.stringify(writes))
    // Attachments another note still shows pass to it (a live one first,
    // then the smallest ID), as in the SQLite stores (HAND_OVER_FILES_SQL);
    // the rest go.
    const heirs = next
      .filter((n) => n.id !== id && n.purgedAt === undefined)
      .sort(
        (a, b) =>
          Number(a.deletedAt !== null) - Number(b.deletedAt !== null) || (a.id < b.id ? -1 : 1),
      )
    const files = read<StoredFile>(FILES).flatMap((f) => {
      if (f.noteId !== id) return [f]
      const heir = heirs.find((n) => n.bodyMd.includes(fileUri(f.id)))
      return heir ? [{ ...f, noteId: heir.id }] : []
    })
    localStorage.setItem(FILES, JSON.stringify(files))
    const revisions = read<StoredRevision>(REVISIONS).filter((r) => r.noteId !== id)
    localStorage.setItem(REVISIONS, JSON.stringify(revisions))
  },
  async purgeNotes(ids, at, hlc) {
    const keys = [NOTES, NOTE_TAGS, NOTE_DRAWINGS, AGENT_WRITES, FILES, REVISIONS]
    const before = keys.map((key) => [key, localStorage.getItem(key)] as const)
    try {
      for (const id of ids) await memoryStorage.purgeNote(id, at, hlc)
    } catch (error) {
      for (const [key, value] of before) {
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
      }
      throw error
    }
  },
  async putRevision(revision) {
    failWith(FAIL_REVISIONS)
    const note = read<Stored>(NOTES).find((n) => n.id === revision.noteId)
    if (!note || note.purgedAt !== undefined) return
    const all = read<StoredRevision>(REVISIONS)
    const current = all.find((r) => r.id === revision.id)
    if (current && (current.noteId !== revision.noteId || current.kind !== revision.kind)) return
    const next = { ...revision, ydoc: revision.ydoc ? Array.from(revision.ydoc) : null }
    localStorage.setItem(
      REVISIONS,
      JSON.stringify([...all.filter((r) => r.id !== revision.id), next]),
    )
  },
  async listRevisions(noteId) {
    return read<StoredRevision>(REVISIONS)
      .filter((r) => r.noteId === noteId)
      .sort(newestFirst)
      .map((revision) => {
        const { ydoc: _, words: __, ...summary } = revision
        return summary
      })
  },
  async getRevision(id) {
    const found = read<StoredRevision>(REVISIONS).find((r) => r.id === id)
    return found ? { ...found, ydoc: found.ydoc ? new Uint8Array(found.ydoc) : null } : null
  },
  async deleteRevisions(noteId, ids) {
    const drop = new Set(ids)
    const kept = read<StoredRevision>(REVISIONS).filter(
      (r) => r.noteId !== noteId || !drop.has(r.id),
    )
    localStorage.setItem(REVISIONS, JSON.stringify(kept))
  },
  async listCompactable(from, to, after, limit) {
    const plain = read<StoredRevision>(REVISIONS).filter(
      (r) => r.kind === 'body' && r.value === null,
    )
    const old = new Map<string, number[]>()
    for (const r of plain) {
      if (r.at < to) old.set(r.noteId, [...(old.get(r.noteId) ?? []), r.at])
    }
    const weighed = new Set(
      [...old]
        .filter(([noteId, times]) => noteId > after && times.length > 1)
        .filter(([, times]) => times.some((at) => at >= from))
        .map(([noteId]) => noteId)
        .sort()
        .slice(0, limit),
    )
    return plain
      .filter((r) => weighed.has(r.noteId))
      .sort((a, b) => (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : newestFirst(a, b)))
      .map(({ noteId, id, at }) => ({ noteId, id, at }))
  },
  async compactRevisions(ids, sweptAt) {
    const drop = new Set(ids)
    const kept = read<StoredRevision>(REVISIONS).filter(
      (r) => !drop.has(r.id) || r.kind !== 'body' || r.value !== null,
    )
    localStorage.setItem(REVISIONS, JSON.stringify(kept))
    if (sweptAt !== null) localStorage.setItem(COMPACTION, String(sweptAt))
  },
  async lastCompaction() {
    const at = localStorage.getItem(COMPACTION)
    return at === null ? null : Number(at)
  },
  async listActivity(since) {
    const notes = read<Stored>(NOTES)
      .filter((n) => n.purgedAt === undefined && n.createdAt >= since)
      .map((n) => ({ id: n.id, createdAt: n.createdAt }))
    return { notes, revisions: activityRevisions(since) }
  },
  async listNoteActivity(ids, since) {
    const wanted = new Set(ids)
    return activityRevisions(since).filter((r) => wanted.has(r.noteId))
  },
  // The fields over the body as stored: what a whole write of the same body would leave.
  async putNoteMeta(note) {
    const current = read<Stored>(NOTES).find((n) => n.id === note.id)
    if (!current) throw new Error('E_NOTE_NOT_FOUND')
    await memoryStorage.putNote({
      ...note,
      bodyMd: current.bodyMd,
      ydoc: Uint8Array.from(current.ydoc),
    })
  },
  async putNote({ agentWrites, linkReview, ...note }) {
    await slowWrite(DELAY_NOTE_WRITES)
    failWith(FAIL_NOTE_WRITES)
    checkNote({ ...note, ...(agentWrites ? { agentWrites } : {}) })
    const all = read<Stored>(NOTES)
    const current = all.find((n) => n.id === note.id)
    if (linkReview) {
      const target = all.find((n) => n.id === linkReview.targetId)
      if (
        !current ||
        current.deletedAt !== null ||
        current.purgedAt !== undefined ||
        current.bookId !== note.bookId ||
        !target ||
        target.deletedAt !== null ||
        target.purgedAt !== undefined ||
        target.bodyVersion !== linkReview.targetVersion ||
        target.bookId !== linkReview.targetBookId ||
        target.title !== linkReview.targetTitle ||
        (linkReview.missingId !== undefined &&
          all.some(
            (n) =>
              n.id === linkReview.missingId && n.deletedAt === null && n.purgedAt === undefined,
          ))
      )
        throw new Error('E_NOTE_BODY_STALE')
    }
    if (current?.purgedAt !== undefined) return
    // Only over the body version the write is based on, as in SQL.
    if (current && (current.bodyVersion ?? 0) !== note.bodyVersion) {
      throw new Error('E_NOTE_BODY_STALE')
    }
    const next = mergeNote(current, {
      ...note,
      ydoc: Array.from(note.ydoc),
      bodyVersion: note.bodyVersion + 1,
    })
    localStorage.setItem(NOTES, JSON.stringify([...all.filter((n) => n.id !== note.id), next]))
    if (!agentWrites) return
    // As in SQL: the note's rows are replaced, each keeping whether it was seen.
    const rows = read<AgentWriteSummary>(AGENT_WRITES)
    const seen = new Set(rows.filter((w) => w.noteId === note.id && w.seen).map((w) => w.writeId))
    const others = rows.filter((w) => w.noteId !== note.id)
    const own = agentWrites.map((row) => ({
      ...row,
      noteId: note.id,
      seen: seen.has(row.writeId) || row.kind === 'aiEdit',
    }))
    localStorage.setItem(AGENT_WRITES, JSON.stringify([...others, ...own]))
  },
  async listAgentWrites(limit) {
    const live = new Set(
      read<Stored>(NOTES)
        .filter((n) => n.deletedAt === null && n.purgedAt === undefined)
        .map((n) => n.id),
    )
    const key = (w: AgentWriteSummary) => `${w.noteId} ${w.writeId}`
    const sorted = read<AgentWriteSummary>(AGENT_WRITES)
      .filter((w) => live.has(w.noteId))
      .sort((a, b) => b.at - a.at || (key(a) < key(b) ? -1 : 1))
    // As in SQL: the newest `limit`, and every unseen row older than those.
    const newest = new Set(sorted.slice(0, limit).map(key))
    return sorted.filter((w) => !w.seen || newest.has(key(w)))
  },
  async authoredNotes() {
    const live = new Set(
      read<Stored>(NOTES)
        .filter((n) => n.deletedAt === null && n.purgedAt === undefined)
        .map((n) => n.id),
    )
    return [...new Set(read<AgentWriteSummary>(AGENT_WRITES).map((w) => w.noteId))].filter((id) =>
      live.has(id),
    )
  },
  async markAgentWritesSeen(noteId, writeIds) {
    const ids = new Set(writeIds)
    let changed = 0
    const rows = read<AgentWriteSummary>(AGENT_WRITES).map((w) => {
      if (w.noteId !== noteId || !ids.has(w.writeId) || w.seen) return w
      changed += 1
      return { ...w, seen: true }
    })
    localStorage.setItem(AGENT_WRITES, JSON.stringify(rows))
    return changed
  },
  async listBooks() {
    return (
      read<Partial<BookRecord> & Omit<BookRecord, 'icon' | 'iconColor' | 'iconHlc'>>(BOOKS)
        .filter((b) => b.deletedAt === null)
        // Read like SQLite does: rows from before notebook icons have none,
        // and a symbol or colour this version does not know is none.
        .map((b): BookRecord => ({
          ...b,
          icon: isNotebookIcon(b.icon) ? b.icon : null,
          iconColor: isTagColor(b.iconColor) ? b.iconColor : null,
          iconHlc: b.iconHlc ?? '',
        }))
    )
  },
  async putBook(book) {
    const all = read<BookRecord>(BOOKS)
    const next = mergeBook(
      all.find((b) => b.id === book.id),
      book,
    )
    localStorage.setItem(BOOKS, JSON.stringify([...all.filter((b) => b.id !== book.id), next]))
  },
  async isLiveBook(id) {
    return read<BookRecord>(BOOKS).some((b) => b.id === id && b.deletedAt === null)
  },
  seedWelcome: async (seed) => {
    const { writeWelcomeSeed } = await import('../../../core/welcome')
    return writeWelcomeSeed(memoryStorage, seed)
  },
  async putBooks(books) {
    const all = new Map(read<BookRecord>(BOOKS).map((b) => [b.id, b]))
    for (const book of books) all.set(book.id, mergeBook(all.get(book.id), book))
    localStorage.setItem(BOOKS, JSON.stringify([...all.values()]))
  },
  async listTags() {
    // Read like SQLite does: a colour neither the palette nor #rrggbb is none.
    return read<TagRecord>(TAGS)
      .filter((t) => t.deletedAt === null)
      .map((t) => ({
        ...t,
        color: isTagColorValue(t.color) ? t.color : null,
        colorHlc: t.colorHlc ?? '',
      }))
  },
  async putTag(tag) {
    const all = read<TagRecord>(TAGS)
    const next = mergeTag(
      all.find((t) => t.id === tag.id),
      tag,
    )
    localStorage.setItem(TAGS, JSON.stringify([...all.filter((t) => t.id !== tag.id), next]))
  },
  async renameTag(tag, searches) {
    await memoryStorage.putTag(tag)
    for (const search of searches) await memoryStorage.putSavedSearch(search)
  },
  async listSavedSearches() {
    return read<SavedSearchRecord>(SAVED_SEARCHES)
      .filter((s) => s.deletedAt === null)
      .sort(savedSearchOrder)
  },
  async putSavedSearch(search) {
    const all = read<SavedSearchRecord>(SAVED_SEARCHES)
    const next = mergeSavedSearch(
      all.find((s) => s.id === search.id),
      search,
    )
    localStorage.setItem(
      SAVED_SEARCHES,
      JSON.stringify([...all.filter((s) => s.id !== search.id), next]),
    )
  },
  async putNoteTag(link) {
    const all = read<NoteTagRecord>(NOTE_TAGS)
    const same = (l: NoteTagRecord) => l.noteId === link.noteId && l.tagId === link.tagId
    const current = all.find(same)
    if (current && current.hlc >= link.hlc) return
    localStorage.setItem(NOTE_TAGS, JSON.stringify([...all.filter((l) => !same(l)), link]))
  },
  async getNoteTag(noteId, tagId) {
    return (
      read<NoteTagRecord>(NOTE_TAGS).find((l) => l.noteId === noteId && l.tagId === tagId) ?? null
    )
  },
  async getNoteDrawings(noteId) {
    return read<NoteDrawingsRecord>(NOTE_DRAWINGS).find((d) => d.noteId === noteId) ?? null
  },
  async putNoteDrawings(record) {
    if (checkDrawings(record.drawings) === null) throw new Error('E_NOTE_DRAWINGS_INVALID')
    if (!read<Stored>(NOTES).some((n) => n.id === record.noteId && n.purgedAt === undefined))
      throw new Error('E_NOTE_NOT_FOUND')
    const all = read<NoteDrawingsRecord>(NOTE_DRAWINGS)
    const current = all.find((d) => d.noteId === record.noteId)
    if (current && current.hlc >= record.hlc) return
    localStorage.setItem(
      NOTE_DRAWINGS,
      JSON.stringify([...all.filter((d) => d !== current), record]),
    )
  },
}
