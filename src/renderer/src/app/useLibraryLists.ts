import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react'
import type {
  BookRecord,
  NoteSummary,
  SavedSearchRecord,
  TagRecord,
  TrashedNote,
} from '../../../core'
import { compareNames } from '../../../core/sort'
import { errorCode } from '../../../core/errors'
import type { Core } from '../core-client'
import { notesLoaded } from '../externalChanges'
import { markWrite } from '../lastWrite'
import {
  changedNotes,
  keepUnchanged,
  patchListed,
  retitled,
  withSummaries,
  withWrites,
} from '../listUpdates'
import type { relayLink } from '../noteRelay'
import type { SearchResults } from '../useSearch'

/** A trashed note as a list row; rows that did not change keep their objects (keepUnchanged). */
const trashRow = (n: TrashedNote): NoteSummary => ({
  id: n.id,
  title: n.title,
  createdAt: n.deletedAt,
  updatedAt: n.deletedAt,
  bodyVersion: 0,
  bookId: n.bookId,
  status: 'none',
  pinned: false,
  tagIds: [],
})

const sameTags = (a: readonly TagRecord[], b: readonly TagRecord[]) =>
  a.length === b.length &&
  a.every((tag, i) => {
    const other = b[i]
    return (
      other?.id === tag.id &&
      other.name === tag.name &&
      other.color === tag.color &&
      other.deletedAt === tag.deletedAt
    )
  })

type LibraryRows = { notes: NoteSummary[]; templates: NoteSummary[] }
function changes(before: LibraryRows, next: LibraryRows) {
  if (before.templates === next.templates) return changedNotes(before.notes, next.notes)
  if (before.notes === next.notes) return changedNotes(before.templates, next.templates)
  // A move between templates and regular notes is one changed ID.
  return changedNotes(before.notes.concat(before.templates), next.notes.concat(next.templates))
}

// Metadata records contain only scalars. Preserve their identity on a note-only
// refresh, so notebook trees, tag indexes and resolved searches remain valid.
function keepRecords<T extends BookRecord | TagRecord | SavedSearchRecord | TrashedNote>(
  before: T[],
  next: T[],
): T[] {
  if (before.length !== next.length) return next
  for (let i = 0; i < next.length; i++) {
    const old = before[i]!
    const row = next[i]!
    if (old === row) continue
    const keys = Object.keys(row) as (keyof T)[]
    if (
      keys.length !== Object.keys(old).length ||
      keys.some((key) => row[key] !== old[key] || !Object.hasOwn(old, key))
    )
      return next
  }
  return before
}

/** The notes, notebooks, tags, saved searches and Trash as the core last listed them, with the writes and titles shown since. */
export function useLibraryLists({
  rerunSearch,
  setResults,
  listLibrary,
}: {
  rerunSearch: () => void
  setResults: Dispatch<SetStateAction<SearchResults | undefined>>
  /** The notes and templates from the page's own storage, so the list is not copied to the core worker and back. */
  listLibrary: () => Promise<{ notes: NoteSummary[]; templates: NoteSummary[] }>
}) {
  const [listsLoaded, setListsLoaded] = useState(false)
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [books, setBooks] = useState<BookRecord[]>([])
  const [tags, setTags] = useState<TagRecord[]>([])
  const [savedSearches, setSavedSearches] = useState<SavedSearchRecord[]>([])
  const [trash, setTrash] = useState<TrashedNote[]>([])
  const [trashRows, setTrashRows] = useState<NoteSummary[]>([])
  const [templates, setTemplates] = useState<NoteSummary[]>([])

  // Moves when this device's agent_writes rows may have changed: a reload of the lists, or a write that changed a note's rows.
  const [authorship, setAuthorship] = useState(0)
  const authorshipChanged = useCallback(() => setAuthorship((n) => n + 1), [])

  // What the core last listed, to name the notes each reload changed.
  const lastListed = useRef<
    { notes: NoteSummary[]; templates: NoteSummary[]; tags: TagRecord[] } | undefined
  >(undefined)

  const refresh = useCallback(
    async (c: Core) => {
      const [listed, nextBooks, nextTags, nextTrash, nextSearches] = await Promise.all([
        listLibrary(),
        c.listBooks(),
        c.listTags(),
        c.listTrash(),
        c.listSavedSearches(),
      ])
      const before = lastListed.current
      // Keep one copy of unchanged summaries across reads. The displayed
      // rows may have optimistic edits, so reconcile those independently.
      const nextNotes = before ? keepUnchanged(before.notes, listed.notes) : listed.notes
      const nextTemplates = before
        ? keepUnchanged(before.templates, listed.templates)
        : listed.templates
      const listedNow = { notes: nextNotes, templates: nextTemplates, tags: nextTags }
      lastListed.current = listedNow
      // A tag's name or colour shows in the link chips of any note.
      const changed =
        before && sameTags(before.tags, nextTags) ? changes(before, listedNow) : undefined
      setTrash((prev) => keepRecords(prev, nextTrash))
      setTrashRows((prev) => keepUnchanged(prev, nextTrash.map(trashRow)))
      // Notes that did not change keep their objects (and their rows their render).
      setTemplates((prev) =>
        prev === before?.templates ? nextTemplates : keepUnchanged(prev, nextTemplates),
      )
      setNotes((prev) => (prev === before?.notes ? nextNotes : keepUnchanged(prev, nextNotes)))
      authorshipChanged()
      setBooks((prev) => keepRecords(prev, nextBooks))
      const sortedTags = [...nextTags].sort((a, b) =>
        compareNames(a.name, b.name, navigator.languages),
      )
      setTags((prev) => keepRecords(prev, sortedTags))
      setSavedSearches((prev) => keepRecords(prev, nextSearches))
      // Results follow edits, renames, trash and restore.
      rerunSearch()
      window.dispatchEvent(notesLoaded(changed))
      return { notes: nextNotes, templates: nextTemplates, books: nextBooks, trash: nextTrash }
    },
    [authorshipChanged, rerunSearch, listLibrary],
  )

  const patch = useCallback(
    async (c: Core, ids: readonly string[]) => {
      const found = await c.noteSummaries([...ids])
      const before = lastListed.current
      const patched = before && patchListed(before.notes, ids, found)
      if (!before || !patched) return refresh(c)
      lastListed.current = { ...before, notes: patched }
      setNotes((prev) => (prev === before.notes ? patched : withSummaries(prev, found)))
      authorshipChanged()
      rerunSearch()
      window.dispatchEvent(notesLoaded(found.map((n) => n.id)))
    },
    [authorshipChanged, refresh, rerunSearch],
  )

  // Every note write dates the note in the lists at once, so an edited note moves without a reload.
  // Not while a change that reloads the lists when done is running (`changeBooks`): a re-dated note could move before the reload removes it, sending the keyboard to the wrong row.
  // Its writes wait until the last reload is done, as the rows it installs may have been read before them.
  const reloadsPending = useRef(0)
  const writesDuringReload = useRef(new Map<string, number>())
  const dateWrites = useCallback(
    (writes: ReadonlyMap<string, number>) => {
      setNotes((list) => withWrites(list, writes))
      setTemplates((list) => withWrites(list, writes))
      setResults((shown) => {
        const found = shown && withWrites(shown.found, writes)
        return shown && found !== shown.found ? { ...shown, found: found! } : shown
      })
    },
    [setResults],
  )
  const showWrites = useCallback(
    (writes: ReadonlyMap<string, number>) => {
      for (const at of writes.values()) markWrite(at)
      if (reloadsPending.current === 0) return dateWrites(writes)
      const held = writesDuringReload.current
      for (const [id, at] of writes) held.set(id, Math.max(at, held.get(id) ?? at))
    },
    [dateWrites],
  )
  const reloadStarted = () => {
    reloadsPending.current += 1
  }
  const reloadDone = () => {
    reloadsPending.current -= 1
    const held = writesDuringReload.current
    if (reloadsPending.current > 0 || held.size === 0) return
    writesDuringReload.current = new Map()
    dateWrites(held)
  }

  const retitleListed = useCallback(
    (id: string, named: string) => {
      setNotes((list) => retitled(list, id, named))
      setTemplates((list) => retitled(list, id, named))
      setResults((shown) => {
        const found = shown && retitled(shown.found, id, named)
        return shown && found !== shown.found ? { ...shown, found: found! } : shown
      })
    },
    [setResults],
  )

  return {
    listsLoaded,
    setListsLoaded,
    notes,
    books,
    tags,
    savedSearches,
    trash,
    trashRows,
    templates,
    authorship,
    authorshipChanged,
    refresh,
    patch,
    reloadStarted,
    reloadDone,
    showWrites,
    retitleListed,
  }
}

export type LibraryLists = ReturnType<typeof useLibraryLists>

/** A note window's changes: its core takes them in, and the lists show its saves and titles. */
export function useNoteWindowChanges({
  core,
  relay,
  lists,
  knownNotes,
}: {
  core: Core | undefined
  relay: { link: ReturnType<typeof relayLink> }
  lists: LibraryLists
  knownNotes: RefObject<ReadonlyMap<string, NoteSummary>>
}) {
  const { showWrites, retitleListed, refresh, patch, authorshipChanged } = lists
  useEffect(() => {
    if (!core) return
    const listening = relay.link.listen((message) => {
      void core
        .relayIn(message)
        .then(() => {
          if (message.kind === 'saved' || message.kind === 'title') {
            window.dispatchEvent(notesLoaded([message.noteId]))
          }
        })
        .catch((e: unknown) => {
          console.warn('W_NOTE_RELAY_IN_FAILED', message.noteId, errorCode(e))
        })
      if (message.kind === 'saved') {
        if (message.authored) authorshipChanged()
        // A note made there (a `[[` link to a new note), or metadata saved there, updates the lists.
        if (knownNotes.current.has(message.noteId)) {
          showWrites(new Map([[message.noteId, message.updatedAt]]))
          if (typeof core.mergeStored === 'function' && typeof patch === 'function') {
            void core
              .mergeStored()
              .then(() => patch(core, [message.noteId]))
              .catch(() => {})
          }
        } else void refresh(core).catch(() => {})
        void core.mirrorTouch([message.noteId])
      } else if (message.kind === 'title') {
        retitleListed(message.noteId, message.title)
      }
    })
    return () => void listening.then((stop) => stop())
  }, [core, relay, showWrites, retitleListed, refresh, patch, authorshipChanged, knownNotes])
}
