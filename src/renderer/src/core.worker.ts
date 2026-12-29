// Runs the core library off the UI thread; the page passes in a storage adapter (Tauri commands are only reachable from the page).
import type { MergeChange, MergeReceipt, MembershipChange } from '../../core/libraryCleanup'
import * as Comlink from 'comlink'
import type { RootContent } from 'hast'
import type {
  AppendOptions,
  DailyNotesSettings,
  Writer,
  WriterKind,
  BatchChange,
  MirrorHost,
  MirrorRunner,
  BookService,
  ExportSink,
  ExportTarget,
  HttpApiCall,
  NoteService,
  NoteStatus,
  SavedSearchService,
  TagService,
  TemplateFillTarget,
  TemplateService,
  TemplateServiceOptions,
  PluginRendererSpec,
  PreviewNote,
  PreviewOptions,
  RenderPluginBlock,
  SearchScope,
  StatusUndo,
  StorageAdapter,
  TagColor,
  TagColorValue,
  WelcomeContent,
} from '../../core'
import { newWriter } from '../../core/authorship'
import { agentReviews } from './agentReviews'
import { applyBatch } from '../../core/batch'
import { createBookService } from '../../core/books'
import { captureNote, captureShare, type SharedNote } from '../../core/capture'
import { duplicateNote } from '../../core/duplicate'
import { createClock } from '../../core/hlc'
import { createIdGenerator } from '../../core/ids'
import { createNoteService } from '../../core/notes/service'
import { observeWrites } from '../../core/observeWrites'
import type { DrawingAppearance } from '../../core/plugins/drawings'
import type { PropertyValue } from '../../core/propertyTypes'
import type { PreviewPlugins } from './workerPreview'
import type { GraphRequest } from './graph/graphWire'
import { createSavedSearchService } from '../../core/savedSearches'
import { createTagService } from '../../core/tags'
import { splitTemplates } from '../../core/libraryLists'
import { seedWelcome } from '../../core/welcome'
import { errorCode } from '../../core/errors'
import { noteCounts } from '../../core/noteCounts'
import { noteTally } from '../../core/noteTally'
import type { CardLabels } from '../../core/preview/card'
import { libraryWarmFeatures } from '../../core/preview/warmFeatures'
import type { SyncEngine, SyncMerge, SyncStatus } from '../../core/sync/engine'
import type { SyncEvent, TransportName } from '../../core/sync/transport'
import { fromWireRelay, relayOut, type RelayOut, type WireRelay } from './noteRelayWire'
import { restorePause } from './restorePause'
import { importRuns } from './importRuns'
import { lazyEngine, lazyOnce } from './lazyStart'
import type { SaveProblemsMessage } from './saving'
import type { WireSync, WireTransport } from './storage/syncWire'
import { fromWire, type WireStorage } from './storage/wire'
import { forwardWorkerLogs, type WorkerLogMessage } from './workerLog'

// The worker's own warnings, errors and uncaught failures go to the page,
// which writes them to the local log (see workerLog.ts).
forwardWorkerLogs(self, (message) => self.postMessage(message))

/** The core's info lines (I_AUTHORSHIP_*), which the console does not forward: codes and IDs only. */
const logInfo = (code: string, ...ids: string[]) =>
  self.postMessage({
    workerLog: { level: 'info', code, ids },
  } satisfies WorkerLogMessage)

// What no launch needs before the first list loads on first use, so the worker's own script
// parses before `init` answers (issue 742).
const loadImport = () => import('./importWorker')
const loadExport = () => import('../../core/export')
const loadMirror = () => import('../../core/mirror')
const loadHttpApi = () =>
  Promise.all([
    import('../../core/ai'),
    import('../../core/httpApi'),
    import('../../core/directWrites'),
  ])
const loadSync = () => Promise.all([import('../../core/sync/engine'), import('./storage/syncWire')])

let service: NoteService | undefined
let relayed: ReturnType<typeof relayOut> | undefined
let books: BookService | undefined
let tags: TagService | undefined
let savedSearches: SavedSearchService | undefined
let templates: (() => Promise<TemplateService>) | undefined
let newId: (() => string) | undefined
let welcome: ((content: WelcomeContent) => Promise<string | null>) | undefined
const imports = importRuns()
const mirror = lazyOnce<Awaited<ReturnType<typeof loadMirror>>, MirrorRunner>(loadMirror)
let mirrorStorage: StorageAdapter | undefined
let reviews: ReturnType<typeof agentReviews> | undefined
function mainReviews() {
  if (!reviews) throw new Error('E_CORE_NOT_READY')
  return reviews
}
let cleanupScan = 0
let httpWriter: Writer | null = null
const sync = lazyEngine<Awaited<ReturnType<typeof loadSync>>, SyncEngine>(loadSync)
let coreParts:
  | {
      storage: StorageAdapter
      clock: ReturnType<typeof createClock>
      newId: () => string
    }
  | undefined
const loadPreview = () => import('./workerPreview')
type PreviewModule = Awaited<ReturnType<typeof loadPreview>>
const preview = lazyOnce<PreviewModule, ReturnType<PreviewModule['createWorkerPreview']>>(
  loadPreview,
)
let plugins: PreviewPlugins | undefined
/** The plugins that draw SVG in this window: only they prune their kept drawings. */
let drawingPlugins: ReadonlySet<string> = new Set()

async function requiredPreview() {
  await preview.start(({ createWorkerPreview }) => createWorkerPreview(required, plugins))
  return preview.current!
}

const required = () => {
  if (!service) throw new Error('E_CORE_NOT_READY')
  return service
}

const restoring = restorePause(imports, () => mirror.current, required)

const requiredTags = () => {
  if (!tags) throw new Error('E_CORE_NOT_READY')
  return tags
}
const requiredSavedSearches = () => {
  if (!savedSearches) throw new Error('E_CORE_NOT_READY')
  return savedSearches
}

const requiredBooks = () => {
  if (!books) throw new Error('E_CORE_NOT_READY')
  return books
}

function deferredTemplates(options: TemplateServiceOptions) {
  const deferred = lazyOnce<typeof import('../../core/templates'), TemplateService>(
    () => import('../../core/templates'),
  )
  return async () => {
    await deferred.start(({ createTemplateService }) => createTemplateService(options))
    return deferred.current!
  }
}

const requiredTemplates = () => {
  if (!templates) throw new Error('E_CORE_NOT_READY')
  return templates()
}

const importParts = () => {
  if (!newId) throw new Error('E_CORE_NOT_READY')
  return {
    notes: required(),
    books: requiredBooks(),
    tags: requiredTags(),
    newId,
    files: mirrorStorage,
  }
}

const coreApi = {
  /**
   * Starts the core on `remote`, the page's storage: Yjs states are coded here, off the UI thread (wire.ts), and a wrapper tells the Markdown mirror of every write. Unsaved notes are sent to the page as a SaveProblemsMessage each time that list changes, and what the core relays to the other windows and takes in from them as a RelayOut.
   * A lean core (a note window's, or a main window other than `main`) leaves compaction and the notebooks' order to the first main window's.
   * A note window's core (`relayAll`) relays every change; another relays a note's changes once another window has spoken of it (see relayGate).
   */
  async init(
    remote: WireStorage,
    node: string,
    options: { lean?: boolean; relayAll?: boolean } = {},
    starters?: TemplateServiceOptions['starters'],
  ) {
    const clock = createClock(node)
    const ids = createIdGenerator()
    newId = ids
    const storage = observeWrites(fromWire(remote), (noteIds) => {
      mirror.current?.touch(noteIds)
      sync.current?.touch()
    })
    mirrorStorage = storage
    coreParts = { storage, clock, newId: ids }
    welcome = (content) => seedWelcome({ storage, clock, content })
    const relay = relayOut((out) => self.postMessage(out), options.relayAll ?? false)
    relayed = relay
    service = createNoteService({
      storage,
      clock,
      newId: ids,
      // On this worker's own channel, ahead of the reply to the call that
      // failed (see SaveProblemsMessage).
      onSaveProblems: (saveProblems) =>
        self.postMessage({ saveProblems } satisfies SaveProblemsMessage),
      relay: relay.send,
      onTakenIn: (takenIn) => self.postMessage({ takenIn } satisfies RelayOut),
      compact: !options.lean,
      log: logInfo,
    })
    books = createBookService({ storage, clock, newId: ids })
    tags = createTagService({ storage, clock, newId: ids })
    savedSearches = createSavedSearchService({ storage, clock, newId: ids })
    templates = deferredTemplates({
      storage,
      notes: service,
      books,
      tags,
      clock,
      newId: ids,
      starters: starters ?? (async () => (await import('./starterTemplates')).starterTemplates()),
    })
    // Its own note service: its writes reach the notes held here as changes from outside
    // (the page merges them, see httpApiHost).
    // One writer for each start of the core, which answers the HTTP API for as long as the app runs.
    httpWriter = newWriter('http', '', node)
    reviews = options.lean ? undefined : agentReviews(() => required().flush())
    if (options.lean) return
    // Notebooks from before sort keys get theirs, in the order they show.
    // On failure they keep showing in that order and the next start retries.
    await books
      .settleOrder()
      .catch((e: unknown) => console.warn('W_BOOK_ORDER_FAILED', errorCode(e)))
  },
  seedWelcome: (content: WelcomeContent) => {
    if (!welcome) throw new Error('E_CORE_NOT_READY')
    return welcome(content)
  },
  list: (limit?: number) => required().list(limit),
  create: (title?: string, bookId?: string | null) => required().create(title, bookId),
  /** A quick capture from the menu bar, saved before it resolves (see captureNote). */
  capture: (
    title: string,
    markdown: string,
    bookId: string | null,
    options?: { status?: NoteStatus; tags?: readonly string[] },
  ) => captureNote(required(), { title, markdown, bookId, ...options }, requiredTags()),
  /** A share from another iPhone app, saved before it resolves (see captureShare). */
  captureShare: (share: SharedNote) => {
    const parts = coreParts
    if (!parts) throw new Error('E_CORE_NOT_READY')
    return captureShare(required(), parts.storage, parts.newId, share)
  },
  pendingAgentBatch: (id: string) => mainReviews().preview(id),
  cancelAgentBatch: (id: string) => mainReviews().cancel(id),
  approveAgentBatch: (id: string) => mainReviews().approve(id),
  undoAgentBatch: (id: string) => mainReviews().undo(id),
  agentOperationHistory: () => mainReviews().history(),
  /** A local HTTP API call (see httpApiHost), after pending edits are saved, so it reads and changes what the editor shows. */
  httpApi: async (call: HttpApiCall) => {
    const notes = required()
    const parts = coreParts
    if (!parts) throw new Error('E_CORE_NOT_READY')
    if (call.clipper) {
      const { runClipperCall } = await import('../../core/clipper')
      return runClipperCall(call, notes, requiredBooks(), parts)
    }
    const [
      { createAiService },
      { runHttpApiCall, writerOfCall, HTTP_API_WRITES },
      { directWrite },
    ] = await loadHttpApi()
    if (!httpWriter) throw new Error('E_CORE_NOT_READY')
    const actor = writerOfCall(call, httpWriter)
    const run = (storage: StorageAdapter) => {
      const ai = createAiService({ ...parts, storage, writer: () => actor, log: logInfo })
      return runHttpApiCall(ai, call, { ...parts, storage }, (prepare) =>
        mainReviews().stage(prepare),
      )
    }
    if (call.op === 'notes.propose') return run(parts.storage)
    if (!HTTP_API_WRITES.includes(call.op)) {
      await notes.flush().catch(() => {})
      return run(parts.storage)
    }
    const history = mainReviews()
    return directWrite(
      parts.storage,
      { id: parts.newId(), actor, operation: call.op },
      async (storage) => {
        await notes.flush()
        return run(storage)
      },
      (receipt) => {
        history.direct(receipt)
        if (receipt.outcome === 'partial') self.postMessage({ partialApiWrite: true })
      },
    )
  },
  open: (id: string, known?: Uint8Array) => required().open(id, known),
  title: (id: string) => required().title(id),
  /** The editor shows the note: it stays in memory until `unhold` (see NoteService.hold). */
  hold: (id: string) => required().hold(id),
  unhold: (id: string) => required().unhold(id),
  read: (id: string) => required().read(id),
  duplicate: (id: string, suffix?: string, tagIds?: string[]) =>
    duplicateNote({ notes: required(), tags: requiredTags() }, id, {
      ...(suffix === undefined ? {} : { suffix }),
      ...(tagIds === undefined ? {} : { tagIds }),
    }),
  headlines: (ids: string[]) => required().headlines(ids),
  excerpts: (ids: string[]) => required().excerpts(ids),
  rowDetails: (ids: string[]) => required().rowDetails(ids),
  taskCounts: (ids: string[]) => required().taskCounts(ids),
  /** Gallery cards' thumbnails: the start of each body as a sanitized tree, by note ID. */
  cardPreviews: async (ids: string[], labels: CardLabels) => {
    const { renderCardPreview } = await import('../../core/preview/card')
    const found: Record<string, RootContent[]> = {}
    for (const [id, markdown] of Object.entries(await required().cardExcerpts(ids))) {
      found[id] = (await renderCardPreview(markdown, labels)).children
    }
    return found
  },
  /** The table layout's properties of `ids` that have front matter, by note ID. */
  properties: (ids: string[]) => required().properties(ids),
  /** A table cell's write; the Yjs update is for the editor's replica of the note. */
  setProperty: async (id: string, key: string, value: PropertyValue) => {
    const { withProperty } = await import('../../core/properties')
    return required().rewriteBody(id, (markdown) => withProperty(markdown, key, value))
  },
  extract: (sourceId: string, markdown: string, title?: string) =>
    required().extract(sourceId, markdown, title),
  applyUpdate: (id: string, update: Uint8Array) => required().applyUpdate(id, update),
  insertAt: (id: string, anchor: Uint8Array | null, markdown: string) =>
    required().insertAt(id, anchor, markdown),
  setTitle: (id: string, title: string) => required().setTitle(id, title),
  setBook: (id: string, bookId: string | null) => required().setBook(id, bookId),
  setStatus: (id: string, status: NoteStatus) => required().setStatus(id, status),
  setStatusUndoable: (id: string, status: NoteStatus) => required().setStatusUndoable(id, status),
  undoStatus: (id: string, undo: StatusUndo) => required().undoStatus(id, undo),
  setPinned: (id: string, pinned: boolean) => required().setPinned(id, pinned),
  setNoteDates: (id: string, dates: { createdAt?: number; updatedAt?: number }) =>
    required().setDates(id, dates),
  batch: (ids: string[], change: BatchChange) =>
    applyBatch({ notes: required(), tags: requiredTags() }, ids, change),
  cleanupLinks: async (ids: string[]) => {
    const scan = ++cleanupScan
    if (!coreParts) throw new Error('E_CORE_NOT_READY')
    return (await import('../../core/libraryCleanup')).scanLinks(
      coreParts.storage,
      ids,
      () => scan !== cleanupScan,
    )
  },
  cleanupDuplicates: async (ids: string[]) => {
    const scan = ++cleanupScan
    if (!coreParts) throw new Error('E_CORE_NOT_READY')
    return (await import('../../core/libraryCleanup')).matchingBodies(
      coreParts.storage,
      ids,
      () => scan !== cleanupScan,
    )
  },
  cancelCleanup: () => {
    cleanupScan++
  },
  cleanupMerge: async (change: MergeChange, undo?: MergeReceipt) => {
    if (!coreParts) throw new Error('E_CORE_NOT_READY')
    return (await import('../../core/libraryCleanup')).mergeMembership(coreParts, change, undo)
  },
  cleanupTag: async (change: MembershipChange) => {
    if (!coreParts) throw new Error('E_CORE_NOT_READY')
    return (await import('../../core/libraryCleanup')).changeMembership(coreParts, change)
  },
  listTags: () => requiredTags().list(),
  addTag: (noteId: string, name: string) => requiredTags().addToNote(noteId, name),
  removeTag: (noteId: string, tagId: string) => requiredTags().removeFromNote(noteId, tagId),
  renameTag: (id: string, name: string) => requiredTags().rename(id, name),
  setTagColor: (id: string, color: TagColorValue | null) => requiredTags().setColor(id, color),
  deleteTag: (id: string) => requiredTags().remove(id),
  listSavedSearches: () => requiredSavedSearches().list(),
  createSavedSearch: (name: string, query: string) => requiredSavedSearches().create(name, query),
  renameSavedSearch: (id: string, name: string) => requiredSavedSearches().rename(id, name),
  setSavedSearchQuery: (id: string, query: string) => requiredSavedSearches().setQuery(id, query),
  placeSavedSearch: (id: string, targetId: string, where: 'before' | 'after') =>
    requiredSavedSearches().place(id, targetId, where),
  deleteSavedSearch: (id: string) => requiredSavedSearches().remove(id),
  /**
   * With `versions` (quitting), typing not kept as a version yet becomes one.
   * Rejects with E_NOTE_SAVE_FAILED when a note could not be saved.
   */
  pendingSaves: () => required().pendingSaves(),
  flush: (options?: { versions?: boolean }) => required().flush(options),
  holdForRestore: restoring.hold,
  resumeAfterRestore: restoring.resume,
  search: (
    query: string,
    scope?: SearchScope,
    options?: { flush?: boolean; shortInTitles?: boolean },
  ) => required().search(query, scope, options),
  taskRows: (...args: Parameters<NoteService['taskRows']>) => required().taskRows(...args),
  editTask: (...args: Parameters<NoteService['editTask']>) => required().editTask(...args),
  searchByMeaning: (query: string, scope?: SearchScope) => required().searchByMeaning(query, scope),
  semanticStatus: () =>
    coreParts?.storage.semanticStatus
      ? coreParts.storage.semanticStatus()
      : Promise.resolve({ state: 'unavailable' as const }),
  trash: (id: string) => required().trash(id),
  restore: (id: string) => required().restore(id),
  listTrash: () => required().listTrash(),
  peekTrashed: (id: string) => required().peekTrashed(id),
  reviewGraphLink: (...args: Parameters<NoteService['reviewGraphLink']>) =>
    required().reviewGraphLink(...args),
  appendGraphLink: (...args: Parameters<NoteService['appendGraphLink']>) =>
    required().appendGraphLink(...args),
  undoGraphLink: (...args: Parameters<NoteService['undoGraphLink']>) =>
    required().undoGraphLink(...args),
  compareGraphNotes: (...args: Parameters<NoteService['compareGraphNotes']>) =>
    required().compareGraphNotes(...args),
  missingLinkSource: (...args: Parameters<NoteService['missingLinkSource']>) =>
    required().missingLinkSource(...args),
  repairGraphLink: (...args: Parameters<NoteService['repairGraphLink']>) =>
    required().repairGraphLink(...args),
  undoGraphRepair: (...args: Parameters<NoteService['undoGraphRepair']>) =>
    required().undoGraphRepair(...args),
  linkSource: (id: string, targetId: string, scope?: readonly string[]) =>
    required().linkSource(id, targetId, scope),
  backlinks: (id: string) => required().backlinks(id),
  mentions: (id: string) => required().mentions(id),
  graphRoute: (...args: Parameters<NoteService['graphRoute']>) => required().graphRoute(...args),
  linkGraph: async (options?: string | GraphRequest) => {
    if (!options || typeof options === 'string' || !options.transferEdges) {
      return required().linkGraph(options)
    }
    const { transferEdges: _transfer, ...request } = options
    const [view, { transferGraph }] = await Promise.all([
      required().linkGraph(request),
      import('./graph/graphWire'),
    ])
    return transferGraph(view)
  },
  linkMention: (...args: Parameters<NoteService['linkMention']>) => required().linkMention(...args),
  undoMention: (...args: Parameters<NoteService['undoMention']>) => required().undoMention(...args),
  releaseGraphSnapshot: (owner: number) => required().releaseGraphSnapshot(owner),
  linkTargets: (ids: string[]) => required().linkTargets(ids),
  noteSummaries: (ids: string[]) => required().summaries(ids),
  purge: (id: string) => required().purge(id),
  discardEmpty: (id: string) => required().discardEmpty(id),
  emptyTrash: () => required().emptyTrash(),
  history: (id: string) => required().history(id),
  compareRevision: (id: string, revisionId: string) => required().compareRevision(id, revisionId),
  restoreRevision: (id: string, revisionId: string) => required().restoreRevision(id, revisionId),
  versionChanges: (id: string) => required().versionChanges(id),
  revisionText: (id: string, revisionId: string) => required().revisionText(id, revisionId),
  restorePassage: (id: string, revisionId: string, range: { from: number; to: number }) =>
    required().restorePassage(id, revisionId, range),
  applyAiEdit: (id: string, edit: { from: number; original: string; replacement: string }) =>
    required().applyAiEdit(id, edit),
  applyPluginEdit: (id: string, edit: { base: string; markdown: string }) =>
    required().applyPluginEdit(id, edit),
  appendToNote: (id: string, text: string, options: AppendOptions) =>
    required().appendToNote(id, text, options),
  undoAgentWrites: (id: string, writer: { kind: WriterKind; names: readonly string[] }) =>
    required().undoAgentWrites(id, writer),
  undoAgentWrite: (id: string, writeId: string) => required().undoAgentWrite(id, writeId),
  restoreAgentWrites: (id: string, token: string) => required().restoreAgentWrites(id, token),
  clearAuthorship: (id: string) => required().clearAuthorship(id),
  agentWrites: (limit: number) => required().agentWrites(limit),
  authoredNotes: () => required().authoredNotes(),
  markWritesSeen: (id: string, writeIds: string[]) => required().markWritesSeen(id, writeIds),
  activity: (now: number) => required().activity(now),
  writing: (now: number) => required().writing(now),
  noteActivity: (ids: string[], now: number) => required().noteActivity(ids, now),
  mergeStored: () => required().mergeStored(),
  /** What another window's core relayed (see NoteService.receive). */
  relayIn: (message: WireRelay) => {
    relayed?.heard(message.noteId)
    return required().receive(fromWireRelay(message))
  },
  listWithTemplates: async () => {
    if (!coreParts) throw new Error('E_CORE_NOT_READY')
    return splitTemplates(await coreParts.storage.listNotes())
  },
  createTemplate: async () => (await requiredTemplates()).create(),
  /**
   * Saves an edit of a template; a built-in one is read-only, so the edit
   * goes to a new template of the user's own (its ID is returned).
   */
  saveTemplate: async (id: string, edit: { title?: string; body?: string }) =>
    (await requiredTemplates()).save(id, edit),
  templateDraft: async (
    id: string,
    now: number,
    bookId: string | null,
    target?: TemplateFillTarget,
  ) => (await requiredTemplates()).draft(id, { now }, bookId, target),
  applyTemplate: async (id: string, now: number, bookId: string | null) =>
    (await requiredTemplates()).apply(id, { now }, bookId),
  applyTemplateTo: async (id: string, noteId: string, now: number) =>
    (await requiredTemplates()).applyTo(id, noteId, { now }),
  openTodaysNote: async (settings: DailyNotesSettings, now: number, create: boolean) => {
    const notes = required()
    const bookService = requiredBooks()
    const [templateService, { openTodaysNote }] = await Promise.all([
      requiredTemplates(),
      import('../../core/dailyNotes'),
    ])
    return openTodaysNote({
      notes,
      templates: templateService,
      books: bookService,
      settings,
      at: now,
      create,
    })
  },
  listBooks: () => requiredBooks().list(),
  createBook: (name: string, parentId: string | null) => requiredBooks().create(name, parentId),
  renameBook: (id: string, name: string) => requiredBooks().rename(id, name),
  moveBook: (id: string, parentId: string | null) => requiredBooks().move(id, parentId),
  placeBook: (id: string, targetId: string, where: 'before' | 'after') =>
    requiredBooks().place(id, targetId, where),
  removeBook: (id: string) => requiredBooks().remove(id),
  setBookAiAccess: (id: string, on: boolean) => requiredBooks().setAiAccess(id, on),
  setBookIcon: (id: string, icon: string | null, color: TagColor | null) =>
    requiredBooks().setIcon(id, icon, color),
  importMarkdown: (...args: import('./importWorker').MarkdownImportArgs) => {
    const parts = importParts()
    return imports.run((stopped) =>
      loadImport().then(({ markdownImport }) => markdownImport(parts, stopped, args)),
    )
  },
  importConverted: (...args: import('./importWorker').ConvertedImportArgs) => {
    const parts = importParts()
    return imports.run((stopped) =>
      loadImport().then(({ convertedImport }) => convertedImport(parts, stopped, args)),
    )
  },
  holdImport: () => imports.hold(),
  resumeImport: () => imports.resume(),
  stopImport: () => imports.stop(),
  planExport: async (target: ExportTarget, untitled: string) => {
    const parts = {
      notes: required(),
      books: requiredBooks(),
      tags: requiredTags(),
    }
    const { planExport } = await loadExport()
    return planExport({ ...parts, target, untitled })
  },
  exportMarkdown: async (target: ExportTarget, sink: ExportSink, untitled: string) => {
    const parts = {
      notes: required(),
      books: requiredBooks(),
      tags: requiredTags(),
    }
    const { exportMarkdown } = await loadExport()
    return exportMarkdown({ ...parts, target, untitled, sink })
  },
  /** Start loading the renderer while the page imports the visible preview. No note is read. */
  preparePreview: async () => {
    await requiredPreview()
  },
  renderPreview: async (markdown: string, options: PreviewOptions) =>
    (await requiredPreview()).renderPreview(markdown, options),
  noteCounts: (markdown: string) => noteCounts(markdown),
  /** The open note's words, characters and tasks, which the page asks for once per text (noteTally.ts). */
  noteTally: (markdown: string) => noteTally(markdown),
  /** The open note's front matter as rows, from its `frontMatterHead`. */
  noteFrontMatter: async (head: string, note: PreviewNote | undefined, untitled: string) => {
    const { noteFrontMatter } = await import('../../core/noteFacts')
    return noteFrontMatter(head, note, untitled)
  },
  /** The open note's preview in pieces; `known` are the keys of the pieces the page shows. */
  renderPreviewPieces: async (markdown: string, options: PreviewOptions, known: string[]) => {
    const { pieces, pluginRevisions } = await requiredPreview()
    return pieces(markdown, { ...options, ...pluginRevisions() }, known)
  },
  /** The preview closed, so the pieces it showed are kept no longer than a note left. */
  forgetShownPieces: () => preview.current?.pieces.forgetShown(),
  /** A preview render the page does not show, which leaves the open note's pieces cached. */
  warmPreviewPieces: async (markdown: string, options: PreviewOptions) => {
    const { pieces, pluginRevisions } = await requiredPreview()
    return pieces.sample(markdown, { ...options, ...pluginRevisions() })
  },
  /** The code languages, math and emoji the open note and the first `listed` notes use. */
  warmFeatures: (openText: string, listed: string[]) => {
    const parts = coreParts
    if (!parts) throw new Error('E_CORE_NOT_READY')
    return libraryWarmFeatures(parts.storage, openText, listed)
  },
  /**
   * The open note's live preview: its pieces with the note's linked notes in, and its task
   * progress and line count. Link targets are asked again when `scope` or the links change.
   */
  renderLivePreview: async (
    markdown: string,
    options: Omit<PreviewOptions, 'noteLinks'>,
    known: string[],
    scope: string,
    headCharacters?: number,
  ) => (await requiredPreview()).livePreview(markdown, options, known, scope, headCharacters),
  /** The plugin drawings the note keeps. */
  noteDrawings: (noteId: string) => {
    const parts = coreParts
    if (!parts) throw new Error('E_CORE_NOT_READY')
    return parts.storage.getNoteDrawings(noteId).then((row) => row?.drawings ?? [])
  },
  /** Keeps the drawing the page rebuilt from a plugin's answer for a block of the note; answers whether the list changed. */
  keepPluginDrawing: (
    noteId: string,
    drawing: {
      pluginId: string
      language: string
      content: string
      appearance: DrawingAppearance
      svg: string
    },
  ) => {
    const parts = coreParts
    if (!parts) throw new Error('E_CORE_NOT_READY')
    const { content, ...kept } = drawing
    // Lazy: keeping parses the note's Markdown, which the worker otherwise loads only to render.
    return import('../../core/plugins/drawings').then(({ blockHash, keepNoteDrawing }) =>
      keepNoteDrawing(
        parts.storage,
        parts.clock,
        noteId,
        { ...kept, hash: blockHash(content) },
        drawingPlugins,
      ),
    )
  },
  /** Plugins' preview renderers; `render` asks the page, which asks the plugin. Pieces rendered before render again. */
  setPluginRenderers: (specs: PluginRendererSpec[], render: RenderPluginBlock) => {
    // The page sends `render` as a proxy; the one before is let go so its port closes.
    ;(plugins?.render as Comlink.Remote<RenderPluginBlock> | undefined)?.[Comlink.releaseProxy]()
    // A window may register renderers before showing any Markdown.
    plugins = { specs, render }
    preview.current?.setPlugins(plugins)
    drawingPlugins = new Set(
      specs.filter((s) => s.output === 'svg').map((s) => s.key.slice(0, s.key.indexOf('/'))),
    )
  },
  /** The notes plugins' blocks may show changed: the pieces that may hold such a block render again, the rest stay. */
  pluginNotesChanged: () => {
    preview.current?.notesChanged()
  },
  /**
   * Prepares the mirror (once); nothing runs until `mirrorReconcile`. Notes a file changed outside Devot is brought back
   * into are written by services of their own and named to `changed`, so the window takes them in as changes from
   * outside, as an HTTP API write.
   */
  startMirror: async (
    host: MirrorHost,
    untitled: string,
    logFailure: (code: string) => void,
    changed?: (noteIds: readonly string[]) => void,
  ) => {
    const storage = mirrorStorage
    const parts = coreParts
    const notes = service
    if (!storage || !parts || !notes) return
    // Failures reach the app's log through the window (codes only).
    await mirror.start(({ createMirrorRunner, createMirrorTakeBack }) =>
      createMirrorRunner({
        storage,
        host,
        untitled,
        onError: logFailure,
        takeBack: createMirrorTakeBack({
          notes: createNoteService({
            storage,
            clock: parts.clock,
            newId: parts.newId,
          }),
          tags: createTagService({
            storage,
            clock: parts.clock,
            newId: parts.newId,
          }),
          storage,
          before: () => notes.flush(),
          ...(changed ? { after: changed } : {}),
        }),
      }),
    )
  },
  /** A full pass soon, unless one for Rust's `generation` ran already. */
  mirrorReconcile: restoring.reconcile,
  /** A pass soon: for the named notes only when nothing else changed, or for every note. */
  mirrorTouch: (noteIds?: readonly string[]) => mirror.current?.touch(noteIds),
  mirrorWake: () => mirror.current?.wake(),
  /** With Bring Back Outside Edits on, a look for files changed outside Devot soon. */
  mirrorRescan: () => mirror.current?.rescan(),
  mirrorStop: () => mirror.current?.stop(),
  /** Runs the sync engine on Rust's store and socket, which the page passes in. */
  async startSync(
    store: WireSync,
    transport: WireTransport,
    onStatus: (status: SyncStatus) => void,
    onApplied: (merges: readonly SyncMerge[]) => void,
    build?: string,
    via: TransportName = 'relay',
  ) {
    const parts = coreParts
    if (!parts) return
    await sync.start(([{ createSyncEngine }, { fromWireSync, fromWireTransport }]) =>
      createSyncEngine({
        ...parts,
        ...(build ? { build } : {}),
        via,
        drawingPlugins: () => drawingPlugins,
        sync: fromWireSync(store),
        transport: fromWireTransport(transport, via),
        onStatus: (status) => void Promise.resolve(onStatus(status)).catch(() => undefined),
        // The page merges the changes into the notes in memory and reloads, as for another process's writes.
        onApplied: (_, merges) => void Promise.resolve(onApplied(merges)).catch(() => undefined),
      }),
    )
  },
  stopSync: () => sync.stop(),
  syncReceived: (event: SyncEvent) => sync.current?.received(event),
  syncTouch: () => sync.current?.touch(),
  syncFocused: () => sync.current?.focused(),
  syncFlush: () => sync.current?.flush(),
  syncAfterRestore: (choice: 'merge' | 'keep') => sync.current?.afterRestore(choice),
}

export type CoreApi = typeof coreApi

Comlink.expose(coreApi)
