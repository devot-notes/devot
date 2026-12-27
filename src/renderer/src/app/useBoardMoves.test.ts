// @vitest-environment happy-dom
import { act, useMemo, useState, useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import type { BatchChange, NoteStatus } from '../../../core'
import type { Core } from '../core-client'
import { renderHook, settle, unmountAll } from '../../../../tests/support/render-hook'
import { useBoardMoves } from './useBoardMoves'
import type { LibraryChanges } from './useLibraryChanges'
import type { ViewState } from './useLibraryView'

afterEach(unmountAll)

interface Card {
  id: string
  status: NoteStatus
}

/** A library whose writes reach the store at once but reach the lists only on `release`, while `hold` is on. */
function fakeLibrary(initial: Record<string, NoteStatus>, refused: readonly string[] = []) {
  const stored = new Map(Object.entries(initial) as [string, NoteStatus][])
  const writes: string[] = []
  const clocks = new Map<string, string>()
  let tick = 0
  const listeners = new Set<() => void>()
  let gate: Promise<void> | undefined
  let open = () => {}
  const read = (): Card[] => [...stored].map(([id, status]) => ({ id, status }))
  let listed = read()
  const write = (ids: readonly string[], status: NoteStatus) => {
    writes.push(`${ids.join(',')} ${status}`)
    const failed = ids.filter((id) => refused.includes(id))
    for (const id of ids) if (!failed.includes(id)) stored.set(id, status)
    return failed
  }
  const refresh = async () => {
    await gate
    listed = read()
    for (const listener of listeners) listener()
  }
  const core = {
    setStatus: async (id: string, status: NoteStatus) => {
      if (write([id], status).length > 0) throw new Error('E_REFUSED')
    },
  } as unknown as Core
  const batchFailures = async (ids: readonly string[], change: BatchChange) => {
    const failed = change.kind === 'status' ? write(ids, change.status) : []
    await refresh()
    return failed
  }
  const changes = {
    changeBooks: async (change: (c: Core) => Promise<unknown>) => {
      await change(core).catch(() => {})
      await refresh()
    },
    batchFailures,
    executeBatch: async (ids: readonly string[], change: BatchChange) => {
      const changed =
        change.kind === 'status' ? ids.filter((id) => stored.get(id) !== change.status) : ids
      const expected = change.kind === 'status' ? change.expected : undefined
      const stale = expected
        ? ids.filter(
            (id) =>
              stored.get(id) !== expected[id]?.status ||
              (expected[id]?.statusHlc !== undefined && expected[id]?.statusHlc !== clocks.get(id)),
          )
        : []
      const failed = [
        ...stale,
        ...(await batchFailures(
          ids.filter((id) => !stale.includes(id)),
          change,
        )),
      ]
      const success = changed.filter((id) => !failed.includes(id))
      const statusHlcs = Object.fromEntries(
        success.map((id) => {
          const before = clocks.get(id) ?? 'initial'
          const after = String(++tick)
          clocks.set(id, after)
          return [id, { before, after }]
        }),
      )
      return {
        changed: success,
        statusHlcs,
        failed: failed.map((id) => ({ id, code: 'E_TEST' })),
      }
    },
    runBatch: async (ids: readonly string[], change: BatchChange) => {
      await batchFailures(ids, change)
    },
    setBatchFailed: () => {},
  } as unknown as LibraryChanges
  return {
    changes,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    listed: () => listed,
    writes,
    stored,
    clocks,
    hold: () => {
      gate = new Promise((resolve) => (open = resolve))
    },
    release: () => {
      gate = undefined
      open()
    },
  }
}

type Library = ReturnType<typeof fakeLibrary>

function useBoard({
  library,
  saved,
  outside,
}: {
  library: Library
  saved?: string
  outside?: boolean
}) {
  const notes = useSyncExternalStore(library.subscribe, library.listed)
  const [movedTo, setMovedTo] = useState<ReadonlyMap<string, NoteStatus>>(() => new Map())
  const boardNotes = useMemo(
    () => notes.map((n) => ({ ...n, status: movedTo.get(n.id) ?? n.status })),
    [notes, movedTo],
  )
  const view = {
    listView: saved ?? 'all',
    activeSearch: saved,
    canBoard: true,
    boardShown: true,
    movedTo,
    workspaceNode: outside ? { id: 'inside' } : undefined,
    workspaceIds: outside ? new Set(['inside']) : undefined,
    liveById: new Map(notes.map((note) => [note.id, { ...note, bookId: 'book' }])),
    boardNotes: saved ? boardNotes.filter((n) => n.status === 'active') : boardNotes,
    boardStatusList: ['none', 'active', 'on_hold', 'completed'],
    setMovedTo,
  } as unknown as ViewState
  return {
    moves: useBoardMoves({ view, editing: true, libraryChanges: library.changes }),
    boardNotes: view.boardNotes,
  }
}

/** Alpha moved to On Hold, written and listed. */
async function boardAfterOneMove(refused: readonly string[] = []) {
  const library = fakeLibrary({ alpha: 'none', bravo: 'none' }, refused)
  const hook = renderHook(useBoard, { props: { library } })
  act(() => hook.current.moves.moveCards(['alpha'], 'on_hold'))
  await settle()
  library.writes.length = 0
  return { library, hook }
}

type Moves = ReturnType<typeof useBoardMoves>

const bravoToActive: [string, (m: Moves) => Promise<void>][] = [
  ['setStatus', (m) => m.setStatus('bravo', 'active')],
  ['setNotesStatus', (m) => m.setNotesStatus(['bravo'], 'active')],
]

describe('useBoardMoves', () => {
  it.each(bravoToActive)(
    'an Undo before %s has reached the lists takes that change back, not the older move',
    async (_, change) => {
      const { library, hook } = await boardAfterOneMove()
      library.hold()
      act(() => void change(hook.current.moves))
      act(() => hook.current.moves.undoMove())
      library.release()
      await settle()
      expect(library.writes).toEqual(['bravo active', 'bravo none'])
      expect(Object.fromEntries(library.stored)).toEqual({ alpha: 'on_hold', bravo: 'none' })
    },
  )

  it.each(bravoToActive)(
    'a %s whose write fails shows nothing and leaves the older move to Undo',
    async (_, change) => {
      const { library, hook } = await boardAfterOneMove(['bravo'])
      await act(() => change(hook.current.moves))
      expect(hook.current.boardNotes.find((n) => n.id === 'bravo')?.status).toBe('none')
      act(() => hook.current.moves.undoMove())
      await settle()
      expect(library.writes).toEqual(['bravo active', 'alpha none'])
    },
  )
})

it('undoes and redoes a move that removed the only matching card, only on that saved board', async () => {
  const library = fakeLibrary({ alpha: 'active', bravo: 'completed' })
  const hook = renderHook(useBoard, { props: { library, saved: 'active' } })
  act(() => hook.current.moves.moveCards(['alpha'], 'completed'))
  await settle()
  expect(hook.current.boardNotes).toEqual([])
  expect(hook.current.moves.canUndo).toBe(true)
  hook.rerender({ library, saved: 'another' })
  expect(hook.current.moves.canUndo).toBe(false)
  hook.rerender({ library, saved: 'active' })
  act(() => hook.current.moves.undoMove())
  await settle()
  expect(library.stored.get('alpha')).toBe('active')
  expect(hook.current.moves.canRedo).toBe(true)
  act(() => hook.current.moves.redoMove())
  await settle()
  expect(library.stored.get('alpha')).toBe('completed')
  expect(library.writes).toEqual(['alpha completed', 'alpha active', 'alpha completed'])
})

it('leaves a moved card alone when it has since left the workspace', async () => {
  const library = fakeLibrary({ alpha: 'active' })
  const hook = renderHook(useBoard, { props: { library, saved: 'active', outside: false } })
  act(() => hook.current.moves.moveCards(['alpha'], 'completed'))
  await settle()
  hook.rerender({ library, saved: 'active', outside: true })
  act(() => hook.current.moves.undoMove())
  await settle()
  expect(library.writes).toEqual(['alpha completed'])
  expect(hook.current.moves.canRedo).toBe(false)
})

it.each(['moveCards', 'setNotesStatus'] as const)(
  'excludes already changed cards from %s undo after a concurrent edit',
  async (action) => {
    const library = fakeLibrary({ alpha: 'none', bravo: 'none' })
    const hook = renderHook(useBoard, { props: { library } })
    library.stored.set('alpha', 'active')
    act(() => void hook.current.moves[action](['alpha', 'bravo'], 'active'))
    await settle()
    act(() => hook.current.moves.undoMove())
    await settle()
    expect(Object.fromEntries(library.stored)).toEqual({ alpha: 'active', bravo: 'none' })
  },
)

it('leaves a newer stored status alone when Undo beats the list refresh and excludes it from Redo', async () => {
  const library = fakeLibrary({ alpha: 'none', bravo: 'none' })
  const hook = renderHook(useBoard, { props: { library } })
  act(() => hook.current.moves.moveCards(['alpha', 'bravo'], 'active'))
  await settle()
  library.stored.set('alpha', 'dropped')
  act(() => hook.current.moves.undoMove())
  await settle()
  expect(Object.fromEntries(library.stored)).toEqual({ alpha: 'dropped', bravo: 'none' })
  library.stored.set('alpha', 'none')
  act(() => hook.current.moves.redoMove())
  await settle()
  expect(Object.fromEntries(library.stored)).toEqual({ alpha: 'none', bravo: 'active' })
})

it('does not offer Redo after a move that another window has already undone', async () => {
  const { library, hook } = await boardAfterOneMove()
  library.stored.set('alpha', 'none')
  act(() => hook.current.moves.undoMove())
  await settle()
  expect(hook.current.moves.canRedo).toBe(false)
})

it('requires the last written status clock on both Undo and Redo', async () => {
  const { library, hook } = await boardAfterOneMove()
  library.clocks.set('alpha', 'another-window')
  act(() => hook.current.moves.undoMove())
  await settle()
  expect(library.stored.get('alpha')).toBe('on_hold')
  expect(hook.current.moves.canRedo).toBe(false)
  act(() => hook.current.moves.moveCards(['bravo'], 'active'))
  await settle()
  act(() => hook.current.moves.undoMove())
  await settle()
  library.clocks.set('bravo', 'newer')
  act(() => hook.current.moves.redoMove())
  await settle()
  expect(library.stored.get('bravo')).toBe('none')
})

it('walks back and forward through successive edits on the same card, including a partial selection', async () => {
  const { library, hook } = await boardAfterOneMove()
  act(() => hook.current.moves.moveCards(['alpha', 'bravo'], 'active'))
  await settle()
  for (const expected of ['on_hold', 'none']) {
    act(() => hook.current.moves.undoMove())
    await settle()
    expect(Object.fromEntries(library.stored)).toEqual({ alpha: expected, bravo: 'none' })
  }
  for (const expected of ['on_hold', 'active']) {
    act(() => hook.current.moves.redoMove())
    await settle()
    expect(library.stored.get('alpha')).toBe(expected)
  }
  expect(library.stored.get('bravo')).toBe('active')
})

it('breaks the undo chain across an intervening same-status write by another window', async () => {
  const { library, hook } = await boardAfterOneMove()
  library.clocks.set('alpha', 'another-window')
  act(() => hook.current.moves.moveCards(['alpha'], 'active'))
  await settle()
  expect(library.stored.get('alpha')).toBe('active')
  for (let i = 0; i < 2; i++) {
    act(() => hook.current.moves.undoMove())
    await settle()
    expect(library.stored.get('alpha')).toBe('on_hold')
  }
})

it('drops a queued undo whose remaining cards conflict after only part of the move succeeded', async () => {
  const library = fakeLibrary({ alpha: 'none', bravo: 'none' }, ['bravo'])
  const hook = renderHook(useBoard, { props: { library } })
  library.hold()
  act(() => hook.current.moves.moveCards(['alpha', 'bravo'], 'active'))
  await settle()
  act(() => hook.current.moves.undoMove())
  library.stored.set('alpha', 'dropped')
  library.release()
  await settle()
  expect(library.stored.get('alpha')).toBe('dropped')
  expect(hook.current.moves.canRedo).toBe(false)
})

it.each(['setStatus', 'setNotesStatus'] as const)(
  'skips an already matching %s even if another window has since moved the card',
  async (action) => {
    const { library, hook } = await boardAfterOneMove()
    library.stored.set('alpha', 'dropped')
    await act(() =>
      action === 'setStatus'
        ? hook.current.moves.setStatus('alpha', 'on_hold')
        : hook.current.moves.setNotesStatus(['alpha'], 'on_hold'),
    )
    expect(library.stored.get('alpha')).toBe('dropped')
    expect(library.writes).toEqual([])
  },
)
