import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { BatchChange, BatchResult } from '../../../core'
import { bookWithDescendants } from '../../../core/books'
import { errorCode } from '../../../core/errors'
import { BatchNotice } from '../BatchNotice'
import type { Core } from '../core-client'
import { t } from '../i18n'
import { saveEdits } from '../saveGuards'
import { useStable } from '../stable'
import { TrashNotice } from '../TrashNotice'
import type { Selection } from '../Sidebar'
import type { LibraryLists } from './useLibraryLists'
import type { ViewState } from './useLibraryView'

/** Writes to notebooks, tags and notes that reload the lists when done, one note or several at once. */
export function useLibraryChanges({
  core,
  lists,
  view,
  showLibrary,
  showLibraryRef,
  setSelected,
  setChangeNotice,
}: {
  core: Core | undefined
  lists: LibraryLists
  view: ViewState
  showLibrary: (next: Selection, options?: { clearFilter?: boolean }) => void
  showLibraryRef: RefObject<
    ((next: Selection, options?: { clearFilter?: boolean }) => void) | undefined
  >
  setSelected: Dispatch<SetStateAction<string | undefined>>
  setChangeNotice: Dispatch<SetStateAction<string | undefined>>
}) {
  const { refresh, reloadStarted, reloadDone, books } = lists
  const { library, workspace, workspaceNode, listView, setMultiIn } = view
  const [renamingBook, setRenamingBook] = useState<string>()
  const [batchProblem, setBatchProblem] = useState<{
    failed: number
    total: number
    conflicts: number
  }>()
  const setBatchFailed = (failed: number, total: number, conflicts = 0) =>
    setBatchProblem({ failed, total, conflicts })
  const currentView = useStable(() => view.listView)
  const currentCore = useStable(() => core)
  const trashRound = useRef(0)
  // Each trash replaces the last one's Undo; `round` restarts the notice's own timer.
  const [trashed, setTrashed] = useState<{
    ids: readonly string[]
    round: number
    owner: Core
    origin: string
  }>()
  /** Runs a notebook change, then reloads the lists; a refused change is logged by code and shown in a notice. */
  const changeBooks = async (change: (c: Core) => Promise<unknown>) => {
    if (!core) return
    setChangeNotice(undefined)
    reloadStarted()
    try {
      await saveEdits(core)
      await change(core).catch((e: unknown) => {
        const code = errorCode(e)
        console.warn('W_BOOK_CHANGE_FAILED', code)
        setChangeNotice(code)
      })
      // Note changes save after a short delay; write them before reloading.
      await saveEdits(core)
      await refresh(core)
    } finally {
      reloadDone()
    }
  }

  const createBook = (parentId: string | null) =>
    changeBooks(async (c) => {
      const id = await c.createBook(t('book.new'), parentId)
      showLibraryRef.current?.({ kind: 'book', id })
      setRenamingBook(id)
    })

  const deleteBook = (id: string) => {
    const family = bookWithDescendants(books, id)
    const showsGone = library.kind === 'book' && family.has(library.id)
    const workspaceGone = workspace !== null && family.has(workspace)
    return changeBooks(async (c) => {
      await c.removeBook(id)
      if (!showsGone) return
      // The notebook the view showed went: inside a workspace the view falls back to its All Notes,
      // and only the workspace's own notebook going leaves it.
      if (workspaceNode && !workspaceGone) showLibrary({ kind: 'book', id: workspaceNode.id })
      else showLibrary({ kind: 'all' })
    })
  }

  const moveNote = (noteId: string, bookId: string | null) =>
    changeBooks((c) => c.setBook(noteId, bookId))

  // A trash, restore or permanent delete can finish after the user has selected different
  // rows. Remove only the successful IDs, retaining the other rows and their range endpoints.
  const forgetMoved = ({ changed, failed }: BatchResult) => {
    if (!changed.length || currentView() !== listView) return
    const removed = new Set(changed)
    setSelected((open) => (open && removed.has(open) ? failed[0]?.id : open))
    setMultiIn((was) => {
      if (!was || was.view !== listView) return was
      const selection = was.selection
      const ids = selection.ids.filter((id) => !removed.has(id))
      if (ids.length === selection.ids.length) return was
      if (ids.length < 2) return
      const anchor = removed.has(selection.anchor) ? ids[0]! : selection.anchor
      const lead = removed.has(selection.lead) ? ids.at(-1)! : selection.lead
      return { view: listView, selection: { ids, anchor, lead } }
    })
  }

  const executeBatch = async (
    ids: readonly string[],
    change: BatchChange,
    notice = true,
  ): Promise<BatchResult> => {
    const unique = [...new Set(ids)]
    const refused = (code: string) => ({ changed: [], failed: unique.map((id) => ({ id, code })) })
    if (!core || !unique.length) return refused('E_BATCH_NOTE')
    if (notice) setBatchProblem(undefined)
    reloadStarted()
    try {
      await saveEdits(core)
      if (currentCore() !== core) return refused('E_BATCH_NOTE')
      const result = await core.batch(unique, change).catch((e: unknown) => refused(errorCode(e)))
      if (currentCore() !== core) return result
      if (result.failed.length > 0) {
        console.warn('W_BATCH_FAILED', change.kind, result.failed.length, result.failed[0]?.code)
        if (notice) setBatchFailed(result.failed.length, unique.length)
      }
      await saveEdits(core)
      // Reload failure must not hide an already committed move from Undo.
      if (currentCore() === core)
        await refresh(core).catch((error: unknown) => {
          const code = errorCode(error)
          console.warn('W_BATCH_REFRESH_FAILED', code)
          if (currentCore() === core) setChangeNotice(code)
        })
      if (
        currentCore() === core &&
        (change.kind === 'trash' || change.kind === 'restore' || change.kind === 'purge')
      )
        forgetMoved(result)
      return result
    } finally {
      reloadDone()
    }
  }
  const runBatch = async (ids: readonly string[], change: BatchChange) => {
    await executeBatch(ids, change)
  }
  // The displayed lists may lag a quick second action. Check equality in the core at write time.
  const moveNotes = (ids: readonly string[], bookId: string | null) =>
    runBatch(ids, { kind: 'book', bookId })
  const setNotesPinned = (ids: readonly string[], pinned: boolean) =>
    runBatch(ids, { kind: 'pinned', pinned })
  // A name typed is found or made; a tag picked from a list goes on by ID,
  // so it is the one picked even when two tags share its name.
  const addTagToNotes = (ids: readonly string[], name: string) =>
    runBatch(ids, { kind: 'addTag', name })
  const putTagOnNotes = (ids: readonly string[], tagId: string) =>
    runBatch(ids, { kind: 'putTag', tagId })
  const removeTagFromNotes = (ids: readonly string[], tagId: string) =>
    runBatch(ids, { kind: 'removeTag', tagId })
  const trashNotes = async (ids: readonly string[]) => {
    const round = ++trashRound.current
    setTrashed(undefined)
    const { changed } = await executeBatch(ids, { kind: 'trash' })
    if (core && currentCore() === core && round === trashRound.current && changed.length)
      setTrashed({ ids: changed, round, owner: core, origin: listView })
  }
  const restoreNotes = (ids: readonly string[]) => runBatch(ids, { kind: 'restore' })
  const undoTrash = async (ids: readonly string[], origin: string) => {
    setTrashed(undefined)
    const { changed } = await executeBatch(ids, { kind: 'restore' })
    if (
      ids.length === 1 &&
      changed.length === 1 &&
      currentCore() === core &&
      currentView() === origin
    )
      setSelected((open) => open ?? changed[0])
  }
  const dismissTrashed = useStable(() => setTrashed(undefined))
  const batchNotice =
    batchProblem || trashed ? (
      <>
        {batchProblem ? (
          <BatchNotice {...batchProblem} onDismiss={() => setBatchProblem(undefined)} />
        ) : null}
        {trashed && trashed.owner === core ? (
          <TrashNotice
            key={trashed.round}
            count={trashed.ids.length}
            onUndo={() => void undoTrash(trashed.ids, trashed.origin)}
            onDismiss={dismissTrashed}
          />
        ) : null}
      </>
    ) : null

  return {
    renamingBook,
    setRenamingBook,
    setBatchFailed,
    batchNotice,
    changeBooks,
    createBook,
    deleteBook,
    moveNote,
    executeBatch,
    runBatch,
    moveNotes,
    setNotesPinned,
    addTagToNotes,
    putTagOnNotes,
    removeTagFromNotes,
    trashNotes,
    restoreNotes,
  }
}

export type LibraryChanges = ReturnType<typeof useLibraryChanges>
