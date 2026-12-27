import { useRef, useState, useSyncExternalStore } from 'react'
import { TEMPLATES_BOOK_ID } from '../../../core/books'
import type { NoteStatus } from '../../../core'
import { errorCode } from '../../../core/errors'
import {
  changesByStatus,
  createBoardHistories,
  moveChanges,
  redoChanges,
  stepChanges,
  undoChanges,
  type BoardMove,
  type StatusChange,
} from '../board'
import { useStable } from '../stable'
import type { LibraryChanges } from './useLibraryChanges'
import type { ViewState } from './useLibraryView'

/** Status changes, and on a board the cards they move, with Undo and Redo per board view. */
export function useBoardMoves({
  view,
  editing,
  libraryChanges,
}: {
  view: ViewState
  editing: boolean
  libraryChanges: LibraryChanges
}) {
  const { listView, canBoard, boardNotes, boardStatusList, setMovedTo } = view
  const { changeBooks, executeBatch, setBatchFailed } = libraryChanges
  // Status changes on a board view, however made (drops, keys, menus, the editor), are kept per view, in memory, so Undo and Redo on a board take back or make again the last one.
  const [boardMoves] = useState(() => createBoardHistories())
  const boardHistory = () => boardMoves.forView(listView)
  const available = useSyncExternalStore(
    boardMoves.subscribe,
    () => (editing && view.boardShown ? boardMoves.available(listView) : 'none'),
    () => 'none',
  )
  const canUndo = available === 'undo' || available === 'both'
  const canRedo = available === 'redo' || available === 'both'
  // A status change can remove a card from the saved query. Undo still needs that
  // card's current status, without reaching into another workspace or the Trash.
  const historyCards = (move: BoardMove) => {
    if (!view.activeSearch) return boardNotes
    return move.flatMap(({ id }) => {
      const note = view.liveById.get(id)
      if (!note || note.bookId === TEMPLATES_BOOK_ID) return []
      if (view.workspaceNode && (!note.bookId || !view.workspaceIds?.has(note.bookId))) return []
      return [{ id, status: view.movedTo.get(id) ?? note.status }]
    })
  }
  // The board shows changes before the lists have them, so an Undo straight after one finds it there.
  const showWhile = async <T>(changes: BoardMove, write: () => Promise<T>): Promise<T> => {
    if (changes.length === 0) return write()
    setMovedTo((shown) => new Map([...shown, ...changes.map((c) => [c.id, c.to] as const)]))
    try {
      return await write()
    } finally {
      setMovedTo((shown) => {
        const left = new Map(shown)
        for (const c of changes) if (left.get(c.id) === c.to) left.delete(c.id)
        return left
      })
    }
  }
  // History entries own their latest written status clocks. A rapid Undo waits for the
  // preceding write's answer, while its optimistic card move remains immediate.
  type Clock = { value: string }
  const [written] = useState(() => new WeakMap<StatusChange, { from: Clock; to: Clock }>())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const applyMove = (
    changes: BoardMove,
    original: BoardMove,
    replay: 'undo' | 'redo' | undefined,
    prior?: Map<string, StatusChange>,
  ) => {
    const history = boardHistory()
    return showWhile(changes, () => {
      const run = async () => {
        const records = new Map(original.map((item) => [item.id, item]))
        const applied = new Set<string>()
        try {
          const current = replay
            ? changes.filter(({ id }) => written.has(records.get(id)!))
            : changes
          const before = new Map(current.map(({ id, from }) => [id, from]))
          let failed = 0
          let conflicts = 0
          for (const [status, ids] of changesByStatus(current)) {
            const expected = Object.fromEntries(
              ids.map((id) => [
                id,
                {
                  status: before.get(id)!,
                  statusHlc: written.get(records.get(id)!)?.[replay === 'undo' ? 'to' : 'from']
                    .value,
                },
              ]),
            )
            const result = await executeBatch(ids, { kind: 'status', status, expected }, false)
            failed += result.failed.length
            for (const failure of result.failed)
              if (failure.code === 'E_BATCH_STATUS_STALE') conflicts++
            for (const id of result.changed) {
              const stamp = result.statusHlcs?.[id]
              if (!stamp) continue
              const card = records.get(id)!
              if (replay) {
                written.get(card)![replay === 'undo' ? 'from' : 'to'].value = stamp.after
              } else {
                // Undoing B→C writes B with a fresh clock. Link that boundary to
                // A→B only when no other writer touched B between the two moves.
                const previous = prior?.get(id)
                const end = previous && written.get(previous)?.to
                const from = end?.value === stamp.before ? end : { value: stamp.before }
                written.set(card, { from, to: { value: stamp.after } })
              }
              applied.add(id)
            }
          }
          if (failed) setBatchFailed(failed, current.length, conflicts)
        } catch (error) {
          console.warn('W_BOARD_MOVE_FAILED', errorCode(error))
        } finally {
          if (applied.size < original.length) {
            for (const item of original) if (!applied.has(item.id)) written.delete(item)
            history.settle(
              original,
              original.filter(({ id }) => applied.has(id)),
            )
          }
        }
      }
      queue.current = queue.current.then(run, run)
      return queue.current
    })
  }
  const recordMove = async (changes: BoardMove) => {
    if (!editing || changes.length === 0) return
    const prior = boardHistory().record(changes)
    await applyMove(changes, changes, undefined, prior)
  }
  const statusOf = (id: string) => view.movedTo.get(id) ?? view.liveById.get(id)?.status
  const setStatus = async (id: string, status: NoteStatus) => {
    if (!editing || (canBoard && statusOf(id) === status)) return
    const changes = canBoard ? moveChanges(boardNotes, [id], status) : []
    if (changes.length) return recordMove(changes)
    await changeBooks((c) => c.setStatus(id, status))
  }
  const setNotesStatus = async (ids: readonly string[], status: NoteStatus) => {
    if (!editing) return
    const requested = canBoard ? ids.filter((id) => statusOf(id) !== status) : ids
    if (!requested.length) return
    const changes = canBoard ? moveChanges(boardNotes, requested, status) : []
    if (changes.length) return recordMove(changes)
    await executeBatch(requested, { kind: 'status', status })
  }
  const moveCards = useStable(
    (ids: readonly string[], status: NoteStatus) =>
      void recordMove(moveChanges(boardNotes, ids, status)),
  )
  const stepCards = useStable(
    (ids: readonly string[], by: 1 | -1) =>
      void recordMove(stepChanges(boardNotes, ids, boardStatusList, by)),
  )
  const replay = (direction: 'undo' | 'redo') => {
    if (!editing) return
    let original: BoardMove = []
    const changes = boardHistory()[direction]((move) => {
      original = move
      return direction === 'undo'
        ? undoChanges(move, historyCards(move))
        : redoChanges(move, historyCards(move))
    })
    if (changes) void applyMove(changes, original, direction)
  }
  const undoMove = useStable(() => replay('undo'))
  const redoMove = useStable(() => replay('redo'))

  return { setStatus, setNotesStatus, moveCards, stepCards, undoMove, redoMove, canUndo, canRedo }
}
