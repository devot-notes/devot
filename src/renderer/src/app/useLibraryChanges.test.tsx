// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, settle, unmountAll } from '../../../../tests/support/render-hook'
import type { BatchChange, BatchResult } from '../../../core'
import type { Core } from '../core-client'
import type { ListSelection } from '../listSelection'
import { useLibraryChanges } from './useLibraryChanges'
import type { LibraryLists } from './useLibraryLists'
import type { ViewState } from './useLibraryView'

const ids = ['a', 'b', 'c']
const selection = (rows: string[]) => ({
  view: 'all|',
  selection: { ids: rows, anchor: rows[0]!, lead: rows.at(-1)! },
})
const gate = () => {
  let open!: (result: BatchResult) => void
  const promise = new Promise<BatchResult>((resolve) => {
    open = resolve
  })
  return { open, promise }
}
function show() {
  const batch = vi.fn<(ids: string[], change: BatchChange) => Promise<BatchResult>>(
    async (rows) => ({ changed: rows, failed: [] }),
  )
  const core = { batch, flush: async () => {} } as unknown as Core
  const refresh = vi.fn<() => Promise<void>>(async () => {})
  const lists = {
    books: [],
    reloadStarted: () => {},
    reloadDone: () => {},
    refresh,
  } as unknown as LibraryLists
  const changeNotice = vi.fn<() => void>()
  const props: { listView: string; other?: Core } = { listView: 'all|' }
  const hook = renderHook(
    ({ listView, other }) => {
      const [open, setSelected] = useState<string | undefined>('a')
      const [multi, setMultiIn] = useState<{ view: string; selection: ListSelection } | undefined>(
        selection(ids),
      )
      const view = {
        listView,
        setMultiIn,
      } as unknown as ViewState
      const changes = useLibraryChanges({
        core: other ?? core,
        lists,
        view,
        showLibrary: () => {},
        showLibraryRef: { current: undefined },
        setSelected,
        setChangeNotice: changeNotice,
      })
      return { open, setSelected, multi, setMultiIn, changes }
    },
    { props },
  )
  const notice = () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(hook.current.changes.batchNotice))
    const status = host.querySelector('[role=status]')?.textContent
    const alert = host.querySelector('[role=alert]')?.textContent
    const undo = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Undo')
    act(() => undo?.click())
    act(() => root.unmount())
    return { status, alert, undo: !!undo }
  }
  return { hook, batch, notice, refresh, changeNotice }
}
afterEach(unmountAll)

it('retains failed trash rows and offers undo for only the rows actually moved', async () => {
  const { hook, batch, notice } = show()
  batch.mockResolvedValueOnce({
    changed: ['a'],
    failed: [
      { id: 'b', code: 'E_TEST' },
      { id: 'c', code: 'E_TEST' },
    ],
  })
  await act(() => hook.current.changes.trashNotes(ids))
  expect(hook.current.multi?.selection).toEqual({ ids: ['b', 'c'], anchor: 'b', lead: 'c' })
  expect(hook.current.open).toBe('b')
  const message = notice()
  expect(message.status).toContain('Moved 1 note')
  expect(message.alert).toContain('Could not change 2 notes')
  expect(message.undo).toBe(true)
  await settle()
  expect(batch).toHaveBeenLastCalledWith(['a'], { kind: 'restore' })
  expect(hook.current.open).toBe('b')
})

it('leaves the selection intact on a failed restore and reports distinct ids only once', async () => {
  const { hook, batch, notice } = show()
  batch.mockRejectedValueOnce(new Error('E_TEST'))
  await act(() => hook.current.changes.restoreNotes([...ids, 'c']))
  expect(hook.current.multi).toEqual(selection(ids))
  expect(hook.current.open).toBe('a')
  expect(notice().alert).toContain('Could not change 3 notes')
})

it('never clears a newer selection while a restore finishes', async () => {
  const { hook, batch } = show()
  const pending = gate()
  batch.mockReturnValueOnce(pending.promise)
  let done!: Promise<void>
  act(() => {
    done = hook.current.changes.restoreNotes(ids)
  })
  await settle()
  const next = selection(['x', 'y'])
  act(() => {
    hook.current.setSelected('x')
    hook.current.setMultiIn(next)
  })
  pending.open({ changed: ids, failed: [] })
  await act(() => done)
  expect(hook.current.open).toBe('x')
  expect(hook.current.multi).toEqual(next)
})

it('leaves only the failed row open after a partially successful confirmed purge', async () => {
  const { hook, batch, notice } = show()
  batch.mockResolvedValueOnce({ changed: ['a', 'b'], failed: [{ id: 'c', code: 'E_TEST' }] })
  await act(() => hook.current.changes.runBatch(ids, { kind: 'purge' }))
  expect(hook.current.open).toBe('c')
  expect(hook.current.multi).toBeUndefined()
  const warning = notice()
  expect(warning.alert).toContain('2 of 3')
  expect(warning.alert).toContain('Could not change 1 note')
  expect(warning.undo).toBe(false)
})

it('does not replace the newest undo with an older, slower trash', async () => {
  const { hook, batch, notice } = show()
  const pending = gate()
  batch.mockReturnValueOnce(pending.promise)
  let done!: Promise<void>
  act(() => {
    done = hook.current.changes.trashNotes(['a'])
  })
  await settle()
  await act(() => hook.current.changes.trashNotes(['b', 'c']))
  pending.open({ changed: ['a'], failed: [] })
  await act(() => done)
  expect(notice().status).toContain('Moved 2 notes')
  await settle()
  expect(batch).toHaveBeenLastCalledWith(['b', 'c'], { kind: 'restore' })
})

it('keeps the undo available when the write succeeds but reloading the list fails', async () => {
  const { hook, refresh, changeNotice, notice } = show()
  refresh.mockRejectedValueOnce(new Error('E_TEST_READ'))
  await act(() => hook.current.changes.trashNotes(ids))
  expect(changeNotice).toHaveBeenCalledWith('E_TEST_READ')
  expect(notice().status).toContain('Moved 3 notes')
  await settle()
})

it('does not navigate to a restored note when undo is used in a different view', async () => {
  const { hook, notice } = show()
  await act(() => hook.current.changes.trashNotes(['a']))
  hook.rerender({ listView: 'other' })
  expect(notice().undo).toBe(true)
  await settle()
  expect(hook.current.open).toBeUndefined()
})

it('never restores a prior library trash in a replacement library', async () => {
  const { hook, notice } = show()
  await act(() => hook.current.changes.trashNotes(ids))
  hook.rerender({ listView: 'all|', other: {} as Core })
  expect(notice().undo).toBe(false)
})

it('distinguishes a status conflict from a failed write when a move only partly applied', () => {
  const { hook, notice } = show()
  act(() => hook.current.changes.setBatchFailed(2, 3, 1))
  const message = notice().alert
  expect(message).toContain('1 of 3')
  expect(message).toContain('Skipped 1 note because its status changed.')
  expect(message).toContain('Could not change 1 note.')
})
