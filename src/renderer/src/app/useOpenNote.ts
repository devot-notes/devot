import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react'
import {
  adjacentNote,
  adjacentNotes,
  stepTarget,
  trailTo,
  visit,
  type Trail,
} from '../../../core/navigation'
import { errorCode } from '../../../core/errors'
import { inEditor } from '../commands/dispatch'
import type { Core } from '../core-client'
import type { EditorHandle } from '../editor/handle'
import { invoke } from '../ipc'
import { openAfter, type ListSelection } from '../listSelection'
import { traceNoteSwitch } from '../noteSwitchTrace'
import { saveEdits } from '../saveGuards'
import { useStable } from '../stable'
import { prepareNoteEditor } from './DeferredNoteEditor'
import type { FocusRequest } from './focusRequest'
import type { LibraryLists } from './useLibraryLists'
import type { ViewState } from './useLibraryView'
import type { useMode } from './useMode'
import type { NoteOpening } from './useNoteOpening'
import type { useViewChanges } from './useViewChanges'

/** Opening, closing and stepping between notes, and where the keyboard goes once one is open. */
export function useOpenNote({
  core,
  selected,
  setSelected,
  setBuiltIn,
  setChangeNotice,
  opening: noteOpening,
  lists,
  view,
  viewChanges,
  modes,
  editorRef,
  paletteFromEditor,
  requestFocus,
}: {
  core: Core | undefined
  selected: string | undefined
  setSelected: Dispatch<SetStateAction<string | undefined>>
  setBuiltIn: Dispatch<SetStateAction<string | undefined>>
  setChangeNotice: Dispatch<SetStateAction<string | undefined>>
  opening: NoteOpening
  lists: LibraryLists
  view: ViewState
  viewChanges: ReturnType<typeof useViewChanges>
  modes: ReturnType<typeof useMode>
  editorRef: RefObject<EditorHandle | null>
  paletteFromEditor: RefObject<boolean>
  requestFocus: (request: FocusRequest) => void
}) {
  const { startOpening, stopOpening, opens, handOver, setShownNote, openingTitle, setTitle } =
    noteOpening
  const { trailRef, trail, moveTrail, openingRef } = noteOpening
  const { notes } = lists
  const { setMulti, workspace, workspaceIds, setWorkspace, libraryBook, groups } = view
  const { listedIds, inTrash } = view
  const { firstNoteWanted, firstTab, firstNoteDone, showLibrary } = viewChanges
  const { mode, setMode, editorMode } = modes
  // Note whose editor takes the keyboard on open: one just created, or opened by a palette action from the editor (opening from the list leaves it there).
  const [takesKeyboard, setTakesKeyboard] = useState<string>()
  /**
   * Opens a note; whether it opened. Its editor takes the keyboard only when
   * asked (`keyboard`: a note just created, or one opened by a key pressed
   * in the editor), or for one a palette action picked from the editor
   * opens. A note opened becomes the trail's newest entry, unless Back or
   * Forward opens it (`fromTrail`). An open overtaken by a later one (quick
   * key presses) leaves the selection to that one.
   */
  const select = async (
    id: string,
    {
      keyboard = false,
      fromTrail = false,
      keepSelection = false,
    }: {
      keyboard?: boolean
      fromTrail?: boolean
      keepSelection?: boolean
    } = {},
  ): Promise<boolean> => {
    traceNoteSwitch(core ? 'open:requested' : 'open:no-core', id, selected)
    if (!core) return false
    // Opening a note shows it alone, unless the selection itself moved the
    // open note (`keepSelection`).
    if (!keepSelection) setMulti(undefined)
    setBuiltIn(undefined)
    const open = startOpening(id)
    // Another note's body is asked for before its title, so it has usually
    // arrived with the title and shows in the same frame. A body later than
    // the title is left to the editor, which keeps the note on screen until then.
    const another = id !== selected
    let body: Uint8Array | undefined
    if (another) {
      void core.hold(id)
      core.open(id).then(
        (opened) => {
          body = opened.state
        },
        () => undefined,
      )
    }
    // A link may point at a note that is gone; leave the selection alone then.
    const title = core.title(id)
    const preparing = prepareNoteEditor()
    const ready = preparing ? Promise.all([title, preparing]).then(([name]) => name) : title
    const name = await ready.catch((e: unknown) => {
      console.warn('W_NOTE_OPEN_FAILED', id, errorCode(e))
      return undefined
    })
    // The note left is saved once this one has opened: its edits are in the core already,
    // which writes each note's in order, and again on quit, so the open need not wait.
    void saveEdits(core)
    const overtaken = open !== opens.current
    traceNoteSwitch(
      overtaken ? 'open:overtaken' : name === undefined ? 'open:no-title' : 'open:title-ready',
      id,
    )
    if (another && (overtaken || name === undefined || !body)) void core.unhold(id)
    if (overtaken) return false
    if (name === undefined) {
      stopOpening()
      return false
    }
    if (body) handOver({ core, noteId: id, state: body })
    setTakesKeyboard(keyboard || paletteFromEditor.current ? id : undefined)
    // Titles from other windows apply to this note from now on, before the render that selects it.
    setShownNote(id)
    setSelected(id)
    traceNoteSwitch('open:selected', id, selected)
    const relayed = openingTitle.current
    setTitle(relayed?.noteId === id ? relayed.title : name)
    if (!fromTrail) moveTrail(visit(trailRef.current, id))
    // A note opened outside the workspace (a note link, a search over every
    // note, the palette) leaves it.
    // A note just made is not listed in this render yet: it was made in the view shown.
    const opened = workspaceIds ? view.liveById.get(id) : undefined
    if (workspaceIds && opened && !(opened.bookId && workspaceIds.has(opened.bookId))) {
      setWorkspace(null)
    }
    return true
  }

  useEffect(() => {
    if (!firstNoteWanted.current || (workspace && (!workspaceIds || libraryBook?.id !== workspace)))
      return
    const resume = firstTab.current ? view.liveById.get(firstTab.current) : undefined
    const open = selected ? view.liveById.get(selected) : undefined
    const inScope = (bookId: string | null) =>
      !workspace || (bookId !== null && workspaceIds?.has(bookId))
    const first =
      resume && inScope(resume.bookId) && notes.some((n) => n.id === resume.id)
        ? resume
        : !workspace || (open && inScope(open.bookId))
          ? undefined
          : (groups.pinned[0] ?? groups.others[0])
    if (!first || first.id === selected) {
      firstNoteDone()
      return
    }
    const timer = setTimeout(() => {
      firstNoteDone()
      void select(first.id)
    })
    return () => clearTimeout(timer)
  })

  /** Saves first, so the note window reads what this window shows. */
  const openNoteWindow = async (id: string) => {
    if (core) await saveEdits(core)
    await invoke('note_window_open', { id }).catch((e: unknown) => {
      const code = errorCode(e)
      console.warn('W_NOTE_WINDOW_OPEN_FAILED', id, code)
      setChangeNotice(code)
    })
  }

  const closeNote = async () => {
    if (core) await saveEdits(core)
    setMulti(undefined)
    setBuiltIn(undefined)
    setSelected(undefined)
  }

  // Back/Forward entries skip deleted notes (the Trash's notes are never entries); templates are entries. The open note is the current entry's or the one a navigation is opening; none in the Trash.
  const onTrail = (now: Trail, opening?: string) => ({
    live: (id: string) => view.liveById.has(id),
    current: opening ?? (inTrash || selected === undefined ? undefined : now.ids[now.at]),
  })
  const backAt = stepTarget(trail, -1, onTrail(trail))
  const forwardAt = stepTarget(trail, 1, onTrail(trail))
  const step = (by: -1 | 1) => {
    const now = trailRef.current
    const at = stepTarget(now, by, onTrail(now, openingRef.current))
    return stepTo(now, at)
  }
  const stepTo = (now: Trail, at: number | undefined) => {
    const id = at === undefined ? undefined : now.ids[at]
    if (at === undefined || id === undefined) return
    moveTrail(trailTo(now, at))
    const keyboard = inEditor(document.activeElement)
    if (inTrash) showLibrary({ kind: 'all' })
    return select(id, { keyboard, fromTrail: true })
  }
  const history = (by: -1 | 1) => {
    const now = trailRef.current
    const where = onTrail(now, openingRef.current)
    const start = stepTarget(now, by, where)
    const items: { id: string; at: number; title: string }[] = []
    const seen = new Set([where.current])
    if (start !== undefined) {
      for (let at = start; at >= 0 && at < now.ids.length && items.length < 12; at += by) {
        const id = now.ids[at]!
        if (seen.has(id)) continue
        seen.add(id)
        const note = view.liveById.get(id)
        if (note) items.push({ id, at, title: note.title })
      }
    }
    return { now, items, selected, inTrash }
  }
  const jump = (menu: ReturnType<typeof history>, index: number) => {
    const item = menu.items[index]
    if (
      !item ||
      menu.now !== trailRef.current ||
      menu.selected !== selected ||
      menu.inTrash !== inTrash ||
      openingRef.current !== undefined ||
      !view.liveById.has(item.id)
    )
      return
    return stepTo(menu.now, item.at)
  }
  const { nextId, previousId } = useMemo(
    () => adjacentNotes(listedIds, selected),
    [listedIds, selected],
  )
  /** Opens the next or previous note, stepping on from one a navigation is opening; from the editor it takes the keyboard there. */
  const openListed = (by: -1 | 1) => {
    const id =
      openingRef.current !== undefined
        ? adjacentNote(listedIds, openingRef.current, by)
        : by === 1
          ? nextId
          : previousId
    if (id === undefined) return
    if (!inTrash) return select(id, { keyboard: inEditor(document.activeElement) })
    startOpening(id)
    setMulti(undefined)
    setSelected(id)
  }
  /** Return or Cmd+Return on a list row: edit the open note's title or body (opening the row's note first). An editor still loading takes the keyboard when loaded. */
  const editNote = async (part: 'title' | 'body', id: string, start = false) => {
    const body = part === 'body'
    setMulti(undefined)
    if (id !== selected) {
      if (!(await select(id, { keyboard: body }))) return
    } else if (body && !editorRef.current) setTakesKeyboard(id)
    if (body && mode === 'preview') setMode(editorMode.current)
    requestFocus({ kind: part, id, start })
  }

  /** The editor could not open its note (gone or in the Trash): close it, so no editor shows a stale title and empty body. */
  const closeUnopenable = useStable((id: string, code: string) => {
    console.warn('W_NOTE_OPEN_FAILED', id, code)
    if (id === selected) setSelected(undefined)
  })

  /** One note left is the open note alone; with several, the open note stays open while selected, else the anchor opens (`openAfter`). Undefined (Escape) goes back to the open note alone. */
  const changeSelection = (next: ListSelection | undefined) => {
    if (!next) return setMulti(undefined)
    const open = next.ids.length > 1 ? openAfter(next, selected) : next.ids[0]
    if (open === undefined) return
    // The editor gives way to the summary; when it comes back, the list
    // keeps the keyboard (a new note's editor took it only once).
    if (next.ids.length > 1) setTakesKeyboard(undefined)
    setMulti(next.ids.length > 1 ? next : undefined)
    if (open === selected) return
    if (!inTrash) return void select(open, { keepSelection: true })
    startOpening(open)
    setSelected(open)
  }

  return {
    takesKeyboard,
    setTakesKeyboard,
    select,
    openNoteWindow,
    closeNote,
    backAt,
    forwardAt,
    step,
    history,
    jump,
    nextId,
    previousId,
    openListed,
    editNote,
    closeUnopenable,
    changeSelection,
  }
}
