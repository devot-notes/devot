// The board layout of the note list: one column per status, in the order of
// NOTE_STATUSES, the notes of each in the order the list has them. A move sets
// the status of every note named through the note service; the board keeps
// its moves so each one undoes as one step.
import { NOTE_STATUSES, type NoteStatus } from '../../core/storage'
import { OVERSCAN_PX, windowRuns, type EntryOffsets } from './listWindow'
import { cardOffsets, type CardHeights } from './cardHeights'
import { createStore } from './store'

interface Card {
  id: string
  status: NoteStatus
}

export interface BoardColumn<T extends Card> {
  status: NoteStatus
  notes: T[]
}

export function boardStatuses(showDropped: boolean): NoteStatus[] {
  return NOTE_STATUSES.filter((status) => showDropped || status !== 'dropped')
}

/** Every column of `statuses`, empty ones too; a note of another status is not on the board. */
export function boardColumns<T extends Card>(
  notes: readonly T[],
  statuses: readonly NoteStatus[],
): BoardColumn<T>[] {
  const columns = statuses.map((status) => ({ status, notes: [] as T[] }))
  const byStatus = new Map(columns.map((c) => [c.status, c]))
  for (const note of notes) byStatus.get(note.status)?.notes.push(note)
  return columns
}

/** The cards column by column, for selecting ranges and stepping through the notes. */
export function boardOrder(columns: readonly BoardColumn<Card>[]): string[] {
  const order: string[] = []
  for (const column of columns) for (const note of column.notes) order.push(note.id)
  return order
}

function positionOf(
  columns: readonly BoardColumn<Card>[],
  from: string,
  positions?: ReadonlyMap<string, number>,
) {
  let index = positions?.get(from)
  if (positions && index === undefined) return
  for (let at = 0; at < columns.length; at++) {
    const notes = columns[at]!.notes
    if (index === undefined) {
      const found = notes.findIndex((note) => note.id === from)
      if (found !== -1) return { at, index: found }
    } else {
      if (index < notes.length) return { at, index }
      index -= notes.length
    }
  }
}

function boardEdge(columns: readonly BoardColumn<Card>[], key: string) {
  if (key === 'Home') return columns.find((c) => c.notes.length)?.notes[0]?.id
  if (key === 'End') return columns.findLast((c) => c.notes.length)?.notes.at(-1)?.id
  return undefined
}

/**
 * The card an arrow key moves to from `from`: up and down within its column,
 * left and right to the same place in the nearest column with cards (its
 * last card when it has fewer). Undefined at an edge.
 */
export function cardStep(
  columns: readonly BoardColumn<Card>[],
  from: string,
  direction: 'up' | 'down' | 'left' | 'right',
  positions?: ReadonlyMap<string, number>,
): string | undefined {
  const position = positionOf(columns, from, positions)
  if (!position) return undefined
  const { at, index } = position
  const column = columns[at]!
  if (direction === 'up' || direction === 'down') {
    return column.notes[index + (direction === 'down' ? 1 : -1)]?.id
  }
  const by = direction === 'right' ? 1 : -1
  for (let i = at + by; i >= 0 && i < columns.length; i += by) {
    const cards = columns[i]!.notes
    if (cards.length > 0) return cards[Math.min(index, cards.length - 1)]!.id
  }
  return undefined
}

/**
 * The card Home, End, Page Up or Page Down moves to from `from`: the first or
 * last, or the first card of the nearest column a page away. Undefined for
 * other keys and at the board's edge.
 */
export function boardJump(
  columns: readonly BoardColumn<Card>[],
  from: string,
  key: string,
  positions?: ReadonlyMap<string, number>,
): string | undefined {
  if (key === 'Home' || key === 'End') return boardEdge(columns, key)
  const by = key === 'PageDown' ? 1 : key === 'PageUp' ? -1 : 0
  if (!by) return undefined
  const at = positionOf(columns, from, positions)?.at
  if (at === undefined) return undefined
  for (let i = at + by; i >= 0 && i < columns.length; i += by) {
    const cards = columns[i]!.notes
    if (cards.length > 0) return cards[0]!.id
  }
  return undefined
}

/**
 * The card Home, End, Page Up or Page Down moves to from a column that has the
 * keyboard while no card does: a page away from that column, not from the
 * board's first one. Undefined for other keys and at the board's edge.
 */
export function columnJump(
  columns: readonly BoardColumn<Card>[],
  status: NoteStatus,
  key: string,
): string | undefined {
  if (key === 'Home' || key === 'End') return boardEdge(columns, key)
  const by = key === 'PageDown' ? 1 : key === 'PageUp' ? -1 : 0
  if (!by) return undefined
  const at = columns.findIndex((c) => c.status === status)
  for (let i = at + by; i >= 0 && i < columns.length; i += by) {
    const cards = columns[i]!.notes
    if (cards.length > 0) return cards[0]!.id
  }
  return undefined
}

/** The status of the column next to `from`'s, if there is one. */
export function statusStep(
  statuses: readonly NoteStatus[],
  from: NoteStatus,
  by: 1 | -1,
): NoteStatus | undefined {
  const at = statuses.indexOf(from)
  return at < 0 ? undefined : statuses[at + by]
}

/**
 * The column a drag over `over` washes: none when every card dragged is in
 * it already, as a drop there changes nothing. `dragged` holds the statuses
 * of this board's dragged cards; notes dragged from elsewhere wash any column.
 */
export function dropWash(
  over: NoteStatus | undefined,
  dragged: ReadonlySet<NoteStatus> | undefined,
): NoteStatus | undefined {
  if (over === undefined) return undefined
  if (dragged && dragged.size === 1 && dragged.has(over)) return undefined
  return over
}

/**
 * Whether a dragleave on a column leaves the column itself.
 * WebKit sends dragleave without a relatedTarget, and crossing into one of the column's own children sends one too.
 */
export function leftColumn(
  box: { left: number; right: number; top: number; bottom: number },
  x: number,
  y: number,
): boolean {
  return !(x > box.left && x < box.right && y > box.top && y < box.bottom)
}

export interface StatusChange {
  id: string
  from: NoteStatus
  to: NoteStatus
}

export type BoardMove = readonly StatusChange[]

/** What moving `ids` to `to` changes: the notes listed that have another status. */
export function moveChanges(
  notes: readonly Card[],
  ids: readonly string[],
  to: NoteStatus,
): BoardMove {
  const byId = new Map(notes.map((n) => [n.id, n]))
  return ids.flatMap((id) => {
    const note = byId.get(id)
    return note && note.status !== to ? [{ id, from: note.status, to }] : []
  })
}

/** What moving each of `ids` one column on (`by`) from its own changes; a note in the last column stays. */
export function stepChanges(
  notes: readonly Card[],
  ids: readonly string[],
  statuses: readonly NoteStatus[],
  by: 1 | -1,
): BoardMove {
  const byId = new Map(notes.map((n) => [n.id, n]))
  return ids.flatMap((id) => {
    const note = byId.get(id)
    const to = note && statusStep(statuses, note.status, by)
    return note && to ? [{ id, from: note.status, to }] : []
  })
}

/** The changes that take `move` back, for the notes that still have the status it gave them. */
export function undoChanges(move: BoardMove, notes: readonly Card[]): BoardMove {
  const byId = new Map(notes.map((n) => [n.id, n]))
  return move.flatMap((change) =>
    byId.get(change.id)?.status === change.to
      ? [{ id: change.id, from: change.to, to: change.from }]
      : [],
  )
}

/** The changes that make `move` again, for the notes that still have the status it found. */
export function redoChanges(move: BoardMove, notes: readonly Card[]): BoardMove {
  const byId = new Map(notes.map((n) => [n.id, n]))
  return move.filter((change) => byId.get(change.id)?.status === change.from)
}

/** The notes of `changes` by the status they get, one write per status. */
export function changesByStatus(changes: BoardMove): [NoteStatus, string[]][] {
  const out = new Map<NoteStatus, string[]>()
  for (const change of changes) {
    const ids = out.get(change.to) ?? []
    ids.push(change.id)
    out.set(change.to, ids)
  }
  return [...out]
}

/** `changes` without the notes whose write failed. */
export function appliedChanges(changes: BoardMove, failed: readonly string[]): BoardMove {
  const missed = new Set(failed)
  return changes.filter((change) => !missed.has(change.id))
}

const MOVES_KEPT = 50

/**
 * The moves made on a board, for Undo and Redo; a new move drops the ones
 * undone. Undo and Redo take what a move changes now (`changesNow`) and pass
 * over a move that changes nothing any more, so a key press is never spent on one.
 */
export function createMoveHistory(limit = MOVES_KEPT, changed?: () => void) {
  let done: BoardMove[] = []
  let undone: BoardMove[] = []
  // An immediate Undo can still hold the original array after the preceding
  // write settles to a subset. Both refer to one history entry.
  const entries = new WeakMap<BoardMove, symbol>()
  const take = (from: BoardMove[], to: BoardMove[], changesNow: (move: BoardMove) => BoardMove) => {
    for (let move = from.pop(); move; move = from.pop()) {
      const changes = changesNow(move)
      if (changes.length === 0) continue
      to.push(move)
      changed?.()
      return changes
    }
    changed?.()
    return undefined
  }
  return {
    available: () =>
      done.length ? (undone.length ? 'both' : 'undo') : undone.length ? 'redo' : 'none',
    record(move: BoardMove) {
      if (move.length === 0) return
      // Only a preceding move on this same board can share an Undo boundary.
      const prior = new Map<string, StatusChange>()
      const pending = new Set(move.map(({ id }) => id))
      for (let i = done.length - 1; i >= 0 && pending.size; i--) {
        for (const card of done[i]!) if (pending.delete(card.id)) prior.set(card.id, card)
      }
      entries.set(move, Symbol())
      done = [...done, move].slice(-limit)
      undone = []
      changed?.()
      return prior
    },
    /** Puts what `move`'s write made (`applied`) in its place; a move that made nothing is dropped. */
    settle(move: BoardMove, applied: BoardMove) {
      const entry = entries.get(move)
      if (!entry) return
      if (applied.length) entries.set(applied, entry)
      const swap = (moves: BoardMove[]) =>
        moves.flatMap((m) => (entries.get(m) !== entry ? [m] : applied.length > 0 ? [applied] : []))
      done = swap(done)
      undone = swap(undone)
      changed?.()
    },
    undo: (changesNow: (move: BoardMove) => BoardMove) => take(done, undone, changesNow),
    redo: (changesNow: (move: BoardMove) => BoardMove) => take(undone, done, changesNow),
  }
}

export type MoveHistory = ReturnType<typeof createMoveHistory>

const BOARDS_KEPT = 20

/** A move history per board (by view key), in memory; the boards used longest ago are forgotten past `limit`. */
export function createBoardHistories(limit = BOARDS_KEPT) {
  const byView = new Map<string, MoveHistory>()
  const changes = createStore(0)
  const changed = () => changes.set(changes.get() + 1)
  return {
    subscribe: changes.subscribe,
    available(view: string) {
      return byView.get(view)?.available() ?? 'none'
    },
    forView(view: string): MoveHistory {
      const history = byView.get(view) ?? createMoveHistory(MOVES_KEPT, changed)
      byView.delete(view)
      byView.set(view, history)
      for (const old of byView.keys()) {
        if (byView.size <= limit) break
        byView.delete(old)
      }
      return history
    },
  }
}

const FIRST_CARDS = 30

export interface ColumnWindow {
  /** The cards to render, as sorted runs [start, end) of the column's cards. */
  runs: [number, number][]
  offsets: EntryOffsets
}

/**
 * The cards a column of a long board renders: those near the part that shows
 * (`view`, from the top of the first card; the first cards while the column
 * has not been measured) and each card of `kept` with its neighbours, so the
 * keyboard never loses its card.
 */
export function columnWindow(
  heights: CardHeights,
  start: number,
  count: number,
  gap: number,
  view: { top: number; height: number } | undefined,
  kept: ReadonlySet<string>,
): ColumnWindow {
  const offsets = cardOffsets(heights, start, count, gap)
  const keep: number[] = []
  for (const id of kept) {
    const at = heights.index.get(id)
    if (at === undefined || at < start || at >= start + count) continue
    const i = at - start
    keep.push(i - 2, i - 1, i, i + 1, i + 2)
  }
  if (!view || view.height === 0 || !heights.measured) {
    for (let i = 0; i < Math.min(count, FIRST_CARDS); i += 1) keep.push(i)
    return { runs: windowRuns(offsets, gap, null, 0, keep), offsets }
  }
  return { runs: windowRuns(offsets, gap, view, OVERSCAN_PX, keep), offsets }
}
