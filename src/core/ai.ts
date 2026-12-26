// What AI tools (the MCP bridge and the local HTTP API, later the in-app assistant) may see and do.
//
// Only notebooks with Allow AI Access on are visible, each on its own (a
// sub-notebook needs its own switch); Templates never is (templates.ts). Their live notes are the only notes
// AI can find or read; trashed notes, notes in no notebook and notes whose
// notebook was deleted never are. Everything else answers as if it did not
// exist, so an error never reveals a hidden note or notebook.
//
// AI writes go through the note service like an import: a body is applied
// to the Yjs document as operations (the text difference), never written as
// a snapshot, so an edit merges with what the app holds of the note. Before
// AI changes an existing note, the body as it was is kept as a version (see
// keepBaseline in notes.ts), so History can bring it back. Each write is
// recorded with its writer in the note's document (authorship.ts).

import { allowedOf, currentSources, narrowAccess } from './aiAccess'
import { previewBatch, type BatchEdit, type BatchProposal } from './aiBatch'
import { queryNotes } from './propertySearch'
import { appendedBody, type AppendOptions } from './append'
import type { Log, WriteField, Writer } from './authorship'
import { buildBookTree, createBookService, flattenBookTree } from './books'
import type { Clock } from './hlc'
import { boundedHead } from './frontMatterHead'
import type { PropertyEntry } from './properties'
import { UUID_V7 } from './ids'
import { MAX_NOTE_LINKS, noteLinks } from './links'
import { MAX_BODY_BYTES, MAX_TITLE_CHARS } from './noteLimits'
import { createNoteService } from './notes'
import { escapeRegExp } from './escapeRegExp'
import { highlightTerms, searchPlan, mergeSearchHits, resolveSearch } from './search'
import {
  MAX_BODY_IDS,
  MAX_HEAD_CHARS,
  NOTE_STATUSES,
  type AiWriteScope,
  type BookRecord,
  type NoteQuery,
  type NoteStatus,
  type NoteSummary,
  type StorageAdapter,
  type TaskPosition,
  type LinkPosition,
} from './storage'
import { cleanTagName, createTagService, sameName } from './tags'
import {
  isHighSurrogate,
  isLowSurrogate,
  lineFeeds,
  trimWhitespace,
  utf8Length,
  wellFormed,
} from './text'
import { clamp } from './clamp'

export const AI_SEARCH_LIMIT = 20
export const MAX_AI_SEARCH_LIMIT = 50
export const MAX_AI_BODY_BYTES = 1024 * 1024
export const MAX_AI_TAGS = 50
export const MAX_AI_PATCHES = 50
const SNIPPET_RADIUS = 80

export interface AiStorage {
  /** Notes filed directly in one of `bookIds`, as `StorageAdapter.searchNotes`. */
  searchNotesInBooks(
    query: NoteQuery,
    bookIds: readonly string[],
    limit: number,
  ): Promise<(NoteSummary & { bodyMd: string })[]>
  countNotesInBooks(bookIds: readonly string[]): Promise<Map<string, number>>
  noteTags(noteId: string): Promise<{ id: string; name: string }[]>
  /** With how many of those notes each tag is on. */
  tagsInBooks(bookIds: readonly string[]): Promise<{ id: string; name: string; notes: number }[]>
}

/**
 * AiStorage from the plain adapter's calls, for storage without its own
 * (the app's, whose Rust store has no AI queries): the same answers, from
 * the note list and a search narrowed to the notebooks.
 */
export function aiStorageOver(storage: StorageAdapter): AiStorage {
  const liveTags = async () =>
    new Map(
      (await storage.listTags()).filter((t) => t.deletedAt === null).map((t) => [t.id, t.name]),
    )
  const inBooks = async (bookIds: readonly string[]) => {
    const wanted = new Set(bookIds)
    return (await storage.listNotes()).filter((n) => n.bookId !== null && wanted.has(n.bookId))
  }
  return {
    async searchNotesInBooks(query, bookIds, limit) {
      if (bookIds.length === 0) return []
      const asked = Math.max(0, Math.floor(limit) || 0)
      if (asked === 0) return []
      const allowed = allowedOf(await storage.listBooks())
      const idsAtStart = new Set(bookIds.filter((id) => allowed.has(id)))
      for (const id of allowed.keys()) if (!idsAtStart.has(id)) allowed.delete(id)
      if (!idsAtStart.size) return []
      const found = (
        await queryNotes(
          storage,
          {
            ...query,
            sets: [...query.sets, { kind: 'book', ids: [...idsAtStart], negate: false }],
          },
          asked,
          allowed,
        )
      ).slice(0, asked)
      const bodies = new Map<string, string>()
      for (let at = 0; at < found.length; at += MAX_BODY_IDS) {
        narrowAccess(allowed, await storage.listBooks())
        const ids = found
          .slice(at, at + MAX_BODY_IDS)
          .filter((n) => n.bookId !== null && idsAtStart.has(n.bookId) && allowed.has(n.bookId))
          .map((n) => n.id)
        if (!ids.length) continue
        for (const body of await storage.getBodies(ids)) bodies.set(body.id, body.bodyMd)
      }
      if (!bodies.size) return []
      narrowAccess(allowed, await storage.listBooks())
      return found.flatMap(({ excerpt: _excerpt, ...summary }) => {
        if (summary.bookId === null || !allowed.has(summary.bookId)) return []
        const bodyMd = bodies.get(summary.id)
        return bodyMd === undefined ? [] : [{ ...summary, bodyMd }]
      })
    },
    async countNotesInBooks(bookIds) {
      const counts = new Map<string, number>()
      for (const note of await inBooks(bookIds)) {
        counts.set(note.bookId!, (counts.get(note.bookId!) ?? 0) + 1)
      }
      return counts
    },
    async noteTags(noteId) {
      const [[note], tags] = await Promise.all([storage.getSummaries([noteId]), liveTags()])
      const tagIds = note?.tagIds ?? []
      return tagIds.flatMap((id) => {
        const name = tags.get(id)
        return name === undefined ? [] : [{ id, name }]
      })
    },
    async tagsInBooks(bookIds) {
      const [notes, tags] = await Promise.all([inBooks(bookIds), liveTags()])
      const counts = new Map<string, number>()
      for (const note of notes) {
        for (const id of note.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      return [...counts].flatMap(([id, count]) => {
        const name = tags.get(id)
        return name === undefined ? [] : [{ id, name, notes: count }]
      })
    },
  }
}

export interface AiServiceOptions {
  /** Without AiStorage's calls of its own, they are made of the plain ones (aiStorageOver). */
  storage: StorageAdapter & Partial<AiStorage>
  clock: Clock
  newId: () => string
  now?: () => number
  atomically?: <T>(work: () => Promise<T>) => Promise<T>
  /** Who the writes are recorded as, asked at each write: an MCP client names itself only once it has connected. */
  writer: () => Writer
  /** Info lines, codes and IDs only (see NoteServiceOptions.log). */
  log?: Log
}

export interface AiNotebookRef {
  id: string
  name: string
}

export interface AiNotebook extends AiNotebookRef {
  notes: number
}

export interface AiSearchHit {
  id: string
  title: string
  notebook: AiNotebookRef
  updatedAt: number
  snippet: string
  task?: TaskPosition & { bodyVersion: number }
  link?: LinkPosition & { bodyVersion: number }
  property?: { key: string; at: number; bodyVersion: number }
}

export interface AiNote {
  id: string
  title: string
  notebook: AiNotebookRef
  status: NoteStatus
  pinned: boolean
  tags: string[]
  createdAt: number
  updatedAt: number
  bodyVersion: number
  properties?: PropertyEntry[]
  markdown: string
}

export interface AiNewNote {
  title: string
  markdown: string
  notebook: string
  notebookMatch?: 'id' | 'name'
}

export interface AiPatch {
  find: string
  replace: string
}

export interface AiNoteUpdate {
  id: string
  title?: string
  /** `patches` are applied one after another, each found in the body as the ones before left it. */
  body?: { markdown: string } | { patches: readonly AiPatch[] }
  notebook?: string
  tags?: readonly string[]
  status?: NoteStatus
}

export interface AiNoteAppend extends AppendOptions {
  id: string
  text: string
}

export interface AiTag {
  name: string
  notes: number
}

export interface AiService {
  previewBatch(edits: readonly BatchEdit[]): Promise<BatchProposal>
  notebooks(): Promise<AiNotebook[]>
  search(query: string, limit?: number): Promise<AiSearchHit[]>
  /** Any ID that is not a visible note fails with E_NOTE_NOT_FOUND. */
  read(id: string): Promise<AiNote>
  attachmentScope(id: string): Promise<AiWriteScope>
  create(input: AiNewNote): Promise<{ id: string; title: string; notebook: AiNotebookRef }>
  /** Keeps the body as it was as a version first; returns the note as it is after the change. */
  update(input: AiNoteUpdate): Promise<AiNote>
  /** Puts text under a heading, or at the end or start of the note (appendInsertion), as a write of the whole body; returns the note after it. */
  append(input: AiNoteAppend): Promise<AiNote>
  /** Never deletes for good. */
  trash(id: string): Promise<{ id: string; title: string }>
  tags(): Promise<AiTag[]>
  /** At the top level or inside an allowed notebook (ID or exact name). */
  createNotebook(input: { name: string; parent?: string }): Promise<AiNotebookRef>
}

const ELLIPSIS = String.fromCodePoint(0x2026)
export function snippet(text: string, terms: readonly string[], radius = SNIPPET_RADIUS): string {
  const pattern = terms
    .filter((t) => t.length > 0)
    .map(escapeRegExp)
    .join('|')
  // Matched in the text itself, so case folding never shifts the position.
  const at = pattern ? Math.max(0, text.search(new RegExp(pattern, 'iu'))) : 0
  let start = Math.max(0, at - radius)
  let end = Math.min(text.length, at + radius)
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) start -= 1
  if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end += 1
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  if (!body) return ''
  return `${start > 0 ? ELLIPSIS : ''}${body}${end < text.length ? ELLIPSIS : ''}`
}

const notFound = () => new Error('E_NOTE_NOT_FOUND')

function cleanTitle(title: string): string {
  const clean = wellFormed(title).trim()
  if (!clean || /[\r\n]/.test(clean) || [...clean].length > MAX_TITLE_CHARS) {
    throw new Error('E_NOTE_TITLE_INVALID')
  }
  return clean
}

/** `limit` is what AI may send as a whole body, or what a note may hold once patched. */
function checkBody(body: string, limit = MAX_AI_BODY_BYTES): void {
  if (utf8Length(body) > limit) throw new Error('E_NOTE_BODY_TOO_LARGE')
  // The app would refuse to save the note again (E_NOTE_LINKS_TOO_MANY).
  if (noteLinks(body).length > MAX_NOTE_LINKS) throw new Error('E_NOTE_LINKS_TOO_MANY')
}

/** E_AI_PATCH_NOT_FOUND when a patch's text is not in the body as the ones before left it; E_AI_PATCH_AMBIGUOUS when found more than once (overlaps too). */
export function applyPatches(body: string, patches: readonly AiPatch[]): string {
  if (patches.length === 0 || patches.length > MAX_AI_PATCHES) {
    throw new Error('E_AI_PATCHES_INVALID')
  }
  // What AI sends is limited as a whole body is; the note may be larger.
  const sent = patches.reduce((sum, p) => sum + utf8Length(p.find) + utf8Length(p.replace), 0)
  if (sent > MAX_AI_BODY_BYTES) throw new Error('E_NOTE_BODY_TOO_LARGE')
  let text = body
  for (const patch of patches) {
    const find = lineFeeds(patch.find)
    if (!find) throw new Error('E_AI_PATCHES_INVALID')
    const at = text.indexOf(find)
    if (at < 0) throw new Error('E_AI_PATCH_NOT_FOUND')
    if (text.indexOf(find, at + 1) >= 0) throw new Error('E_AI_PATCH_AMBIGUOUS')
    text = text.slice(0, at) + lineFeeds(patch.replace) + text.slice(at + find.length)
  }
  return text
}

function cleanTagNames(names: readonly string[]): string[] {
  if (names.length > MAX_AI_TAGS) throw new Error('E_AI_TAGS_TOO_MANY')
  const out: string[] = []
  for (const name of names) {
    const clean = cleanTagName(name)
    if (!out.some((n) => sameName(n, clean))) out.push(clean)
  }
  return out
}

export function createAiService(options: AiServiceOptions): AiService {
  const { storage, clock, newId } = options
  const over = aiStorageOver(storage)
  const aiStorage: AiStorage = {
    searchNotesInBooks: storage.searchNotesInBooks?.bind(storage) ?? over.searchNotesInBooks,
    countNotesInBooks: storage.countNotesInBooks?.bind(storage) ?? over.countNotesInBooks,
    noteTags: storage.noteTags?.bind(storage) ?? over.noteTags,
    tagsInBooks: storage.tagsInBooks?.bind(storage) ?? over.tagsInBooks,
  }
  const now = options.now ?? Date.now
  const atomically = options.atomically ?? (<T>(work: () => Promise<T>) => work())
  const grant = ({ id, aiAccessHlc, deletedHlc }: BookRecord) => ({ id, aiAccessHlc, deletedHlc })
  // A call owns its adapter. The grant travels with each write across the
  // worker boundary and never enters the note document or sync payload.
  const scoped = (book: BookRecord, destination = book, insert = false) => {
    let source = grant(book)
    const target = grant(destination)
    const wrap = <T extends object>(row: T) => ({
      ...row,
      aiScope: { source, target, insert },
    })
    const adapter = Object.create(storage) as StorageAdapter
    adapter.putNote = async (note) => {
      await storage.putNote(wrap(note))
      insert = false
      if (note.bookId === target.id) source = target
    }
    adapter.putNoteMeta = async (note) => {
      await storage.putNoteMeta(wrap(note))
      if (note.bookId === target.id) source = target
    }
    adapter.putBook = async (child) => {
      const parents = new Map([[book.id, book]])
      narrowAccess(parents, await storage.listBooks())
      if (!parents.size || child.parentId !== book.id) throw new Error('E_BOOK_NOT_FOUND')
      await storage.putBook(wrap(child))
    }
    adapter.putNoteTag = (link) => storage.putNoteTag(wrap(link))
    return adapter
  }
  // History compaction belongs to the app, outside the writer's transaction.
  const notesFor = (adapter: StorageAdapter) =>
    createNoteService({
      storage: adapter,
      clock,
      newId,
      now,
      compact: false,
      ...(options.log ? { log: options.log } : {}),
    })
  const touching = async <T>(
    notes: ReturnType<typeof notesFor>,
    id: string,
    work: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await work()
    } finally {
      await notes.release(id)
    }
  }
  const tagService = createTagService({ storage, clock, newId, now })

  const allowed = async (live?: readonly BookRecord[]) =>
    allowedOf(live ?? (await storage.listBooks()))

  const ref = (book: BookRecord): AiNotebookRef => ({ id: book.id, name: book.name })

  const resolveBook = async (notebook: string, match?: 'id' | 'name'): Promise<BookRecord> => {
    const books = await allowed()
    const byId = books.get(notebook)
    if (byId && match !== 'name') return byId
    if (match === 'id') throw new Error('E_BOOK_NOT_FOUND')
    const named = [...books.values()].filter((b) => b.name === notebook)
    if (named.length > 1) throw new Error('E_BOOK_AMBIGUOUS')
    const [book] = named
    if (!book) throw new Error('E_BOOK_NOT_FOUND')
    return book
  }

  const visible = async (id: string) => {
    if (!UUID_V7.test(id)) throw notFound()
    const record = await storage.getNote(id)
    const book = record?.bookId ? (await allowed()).get(record.bookId) : undefined
    if (!record || !book) throw notFound()
    return { record, book }
  }

  const recheck = async (
    { record, book }: Awaited<ReturnType<typeof visible>>,
    target?: BookRecord,
  ) => {
    const books = new Map([[book.id, book]])
    if (target && target.id !== book.id) books.set(target.id, target)
    const [live] = await currentSources(storage, books, [record])
    const current = books.get(book.id)
    if (!live || !current) throw notFound()
    if (target && !books.has(target.id)) throw new Error('E_BOOK_NOT_FOUND')
    return current
  }

  /** Whether setTags would change the note's tags. */
  const tagsChange = async (noteId: string, wanted: readonly string[]) => {
    const current = await aiStorage.noteTags(noteId)
    return (
      current.some((tag) => !wanted.some((name) => sameName(name, tag.name))) ||
      wanted.some((name) => !current.some((tag) => sameName(tag.name, name)))
    )
  }

  /** Reusing a tag only hidden notebooks have would confirm its name, so the name is refused before anything is written. */
  const refuseHiddenTags = async (noteId: string, wanted: readonly string[]) => {
    const current = await aiStorage.noteTags(noteId)
    const missing = wanted.filter((name) => !current.some((tag) => sameName(tag.name, name)))
    if (missing.length === 0) return
    const visibleTags = await aiStorage.tagsInBooks([...(await allowed()).keys()])
    const live = (await tagService.list()).filter((tag) => tag.deletedAt === null)
    for (const name of missing) {
      if (
        !visibleTags.some((tag) => sameName(tag.name, name)) &&
        live.some((tag) => sameName(tag.name, name))
      ) {
        throw new Error('E_TAG_NAME_INVALID')
      }
    }
  }

  /** A name an existing visible tag has, in any case, puts that tag on the note (tag names are unique). */
  const setTags = async (noteId: string, wanted: readonly string[], book: BookRecord) => {
    const scopedTags = createTagService({ storage: scoped(book), clock, newId, now })
    const current = await aiStorage.noteTags(noteId)
    const books = await allowed()
    const visibleTags = await aiStorage.tagsInBooks([...books.keys()])
    const missing = wanted.filter((name) => !current.some((tag) => sameName(tag.name, name)))
    for (const tag of current) {
      if (!wanted.some((name) => sameName(name, tag.name))) {
        await scopedTags.removeFromNote(noteId, tag.id)
      }
    }
    for (const name of missing) {
      const existing = visibleTags.find((tag) => sameName(tag.name, name))
      const tagId = existing?.id ?? (await scopedTags.ensure(name))
      await scopedTags.putOnNote(noteId, tagId)
    }
  }

  const service: AiService = {
    previewBatch: (edits) =>
      previewBatch(
        {
          storage,
          writer: options.writer,
          newId,
          visible,
          adapter: scoped,
          notesFor,
          atomically,
          patch: (body, patches) => {
            const result = applyPatches(body, patches)
            checkBody(result)
            return result
          },
        },
        edits,
      ),
    async notebooks() {
      const live = await storage.listBooks()
      const books = await allowed(live)
      const counts = await aiStorage.countNotesInBooks([...books.keys()])
      const latest = await storage.listBooks()
      narrowAccess(books, latest)
      return flattenBookTree(buildBookTree(latest)).flatMap((node) => {
        const book = books.get(node.id)
        return book ? [{ ...ref(book), notes: counts.get(book.id) ?? 0 }] : []
      })
    },

    async search(query, limit = AI_SEARCH_LIMIT) {
      const { branches, spans } = searchPlan(query)
      if (!branches.length) throw new Error('E_SEARCH_QUERY_EMPTY')
      const [initialBooks, tags] = await Promise.all([storage.listBooks(), storage.listTags()])
      let all = initialBooks
      const books = allowedOf(all)
      if (books.size === 0) return []
      // `book:` names only notebooks AI may see.
      const terms = highlightTerms(
        spans.map((span) => span.clause),
        tags,
      ).body
      const count = clamp(Math.floor(limit) || 1, 1, MAX_AI_SEARCH_LIMIT)
      const pages = []
      for (const branch of branches) {
        const resolved = resolveSearch(branch, { books: all, tags, nameable: [...books.values()] })
        if (!resolved) continue
        const reader = resolved.properties?.length ? over : aiStorage
        const page = await reader.searchNotesInBooks(resolved, [...books.keys()], count)
        // A switch can change during a read. Only shrink this request's access,
        // before starting the next branch and before returning any earlier hits.
        all = await storage.listBooks()
        narrowAccess(books, all)
        if (!books.size) return []
        pages.push(page)
      }
      const found = mergeSearchHits(
        pages.map((page) => page.filter((row) => row.bookId !== null && books.has(row.bookId))),
        count,
      )
      const hits: AiSearchHit[] = []
      for (const summary of await currentSources(storage, books, found)) {
        const book = books.get(summary.bookId)
        if (!book) continue
        const { task, link, property, bodyMd, bodyVersion } = summary
        const line = task
          ? bodyMd
              .slice(task.at + 2)
              .split(/[\r\n]/, 1)[0]!
              .trim()
          : bodyMd
        hits.push({
          id: summary.id,
          title: summary.title,
          notebook: ref(book),
          updatedAt: summary.updatedAt,
          snippet: snippet(line, terms),
          ...(task ? { task: { ...task, bodyVersion } } : {}),
          ...(link ? { link: { ...link, bodyVersion } } : {}),
          ...(property ? { property: { ...property, bodyVersion } } : {}),
        })
      }
      return hits
    },

    async attachmentScope(id) {
      const source = grant(await recheck(await visible(id)))
      return { source, target: source, insert: false }
    },

    async read(id) {
      const { record, book } = await visible(id)
      const tags = (await aiStorage.noteTags(id))
        .map((t) => t.name)
        .sort((a, b) => a.localeCompare(b))
      const head = boundedHead(record.bodyMd, MAX_HEAD_CHARS)
      const properties = head ? (await import('./properties')).propertyEntries(head) : []
      const current = await recheck({ record, book })
      return {
        id,
        ...(properties.length ? { properties } : {}),
        title: record.title,
        notebook: ref(current),
        status: record.status,
        pinned: record.pinned,
        tags,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        bodyVersion: record.bodyVersion,
        markdown: record.bodyMd,
      }
    },

    async create({ title, markdown, notebook, notebookMatch }) {
      const clean = cleanTitle(title)
      const body = lineFeeds(markdown)
      checkBody(body)
      return atomically(async () => {
        const book = await resolveBook(notebook, notebookMatch)
        const notes = notesFor(scoped(book, book, true))
        const id = await notes.create(clean, book.id)
        try {
          await touching(notes, id, () =>
            notes.agentWrite(id, { writer: options.writer(), markdown: body, created: true }),
          )
        } catch (error) {
          // The app gives no transaction (core.worker.ts), so the empty note is taken back here.
          await notes
            .trash(id)
            .then(() => notes.purge(id))
            .catch(() => console.warn('W_AI_CREATE_CLEANUP_FAILED', id))
          throw error
        }
        return { id, title: clean, notebook: ref(book) }
      })
    },

    async update({ id, title, body, notebook, tags, status }) {
      if (
        title === undefined &&
        body === undefined &&
        notebook === undefined &&
        tags === undefined &&
        status === undefined
      ) {
        throw new Error('E_AI_UPDATE_EMPTY')
      }
      const newTitle = title === undefined ? undefined : cleanTitle(title)
      if (status !== undefined && !NOTE_STATUSES.includes(status)) {
        throw new Error('E_NOTE_STATUS_INVALID')
      }
      const wantedTags = tags === undefined ? undefined : cleanTagNames(tags)
      if (body !== undefined && 'markdown' in body) checkBody(lineFeeds(body.markdown))
      await atomically(async () => {
        const { record, book } = await visible(id)
        const target = notebook === undefined ? book : await resolveBook(notebook)
        const notes = notesFor(scoped(book, target))
        await touching(notes, id, async () => {
          let markdown: string | undefined
          if (body !== undefined) {
            if ('markdown' in body) {
              markdown = lineFeeds(body.markdown)
            } else {
              // Patched as the note's document holds the text, which the
              // edit is the difference from.
              markdown = applyPatches((await notes.read(id)).bodyMd, body.patches)
              checkBody(markdown, MAX_BODY_BYTES)
            }
          }
          const retitled = newTitle !== undefined && newTitle !== record.title
          const moved = target.id !== record.bookId
          const restatused = status !== undefined && status !== record.status
          if (wantedTags !== undefined) await refuseHiddenTags(id, wantedTags)
          const retagged = wantedTags !== undefined && (await tagsChange(id, wantedTags))
          const fields: WriteField[] = [
            ...(retitled ? (['title'] as const) : []),
            ...(moved ? (['notebook'] as const) : []),
            ...(retagged ? (['tags'] as const) : []),
            ...(restatused ? (['status'] as const) : []),
          ]
          await recheck({ record, book }, target)
          await notes.agentWrite(id, {
            writer: options.writer(),
            ...(markdown === undefined ? {} : { markdown }),
            fields,
          })
          if (retitled) await notes.setTitle(id, newTitle)
          if (moved) await notes.setBook(id, target.id)
          if (restatused) await notes.setStatus(id, status)
        })
        if (wantedTags !== undefined) await setTags(id, wantedTags, target)
      })
      return service.read(id)
    },

    async append({ id, text, heading, position, separator }) {
      checkBody(lineFeeds(text))
      await atomically(async () => {
        const source = await visible(id)
        const notes = notesFor(scoped(source.book))
        const where: AppendOptions = {
          position,
          ...(heading === undefined ? {} : { heading }),
          ...(separator === undefined ? {} : { separator }),
        }
        await touching(notes, id, async () => {
          // Placed in the text as the note's document holds it, which the edit is the difference from.
          const markdown = appendedBody((await notes.read(id)).bodyMd, text, where)
          checkBody(markdown, MAX_BODY_BYTES)
          await recheck(source)
          await notes.agentWrite(id, { writer: options.writer(), markdown, fields: [] })
        })
      })
      return service.read(id)
    },

    async trash(id) {
      return atomically(async () => {
        const { record, book } = await visible(id)
        const notes = notesFor(scoped(book))
        await touching(notes, id, async () => {
          await notes.agentWrite(id, { writer: options.writer(), fields: ['trash'] })
          await notes.trash(id)
        })
        return { id, title: record.title }
      })
    },

    async tags() {
      const books = await allowed()
      if (books.size === 0) return []
      const found = await aiStorage.tagsInBooks([...books.keys()])
      // Counts span notebooks. Withhold the whole aggregate if its scope shrank.
      const size = books.size
      narrowAccess(books, await storage.listBooks())
      if (books.size !== size) return []
      return found
        .map(({ name, notes: count }) => ({ name, notes: count }))
        .sort((a, b) => a.name.localeCompare(b.name))
    },

    async createNotebook({ name, parent }) {
      return atomically(async () => {
        const parentBook = parent === undefined ? undefined : await resolveBook(parent)
        const clean = trimWhitespace(wellFormed(name))
        // Notebooks are named in calls by exact name: a second one of a name
        // AI can see would make that name ambiguous.
        if ([...(await allowed()).values()].some((b) => b.name === clean)) {
          throw new Error('E_BOOK_NAME_TAKEN')
        }
        const bookService = createBookService({
          storage: parentBook ? scoped(parentBook) : storage,
          clock,
          newId,
          now,
        })
        const id = await bookService.create(clean, parentBook?.id ?? null, { aiAccess: true })
        return { id, name: clean }
      })
    },
  }
  return service
}
