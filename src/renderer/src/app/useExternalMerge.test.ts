// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MergedStored, OpenedNote } from '../../../core'
import { MAX_BODY_IDS } from '../../../core/storage'
import { renderHook, settle, unmountAll } from '../../../../tests/support/render-hook'
import type { Core } from '../core-client'
import type { EditorHandle } from '../editor/handle'
import { dbChanged } from '../externalChanges'
import { useExternalMerge } from './useExternalMerge'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', true))

afterEach(unmountAll)

const VECTOR = new Uint8Array([1])
const STATE = new Uint8Array([2])

function merging(merged: () => Promise<MergedStored>) {
  const core = {
    mergeStored: vi.fn<() => Promise<MergedStored>>(merged),
    open: vi.fn<(id: string, known?: Uint8Array) => Promise<OpenedNote>>(async (id) => ({
      id,
      title: 'Plan',
      state: STATE,
    })),
    flush: vi.fn<() => Promise<void>>(async () => {}),
    mirrorTouch: vi.fn<() => Promise<void>>(async () => {}),
  }
  const editor = {
    noteId: 'n1',
    vector: () => VECTOR,
    takeState: vi.fn<(state: Uint8Array) => void>(),
  }
  const props = {
    core: core as unknown as Core,
    selected: 'n1',
    inTrash: false,
    opens: { current: 0 },
    editorRef: { current: editor as unknown as EditorHandle },
    setTitle: vi.fn<(title: string) => void>(),
    refresh: vi.fn<(c: Core) => Promise<void>>(async () => {}),
    patch: vi.fn<(c: Core, ids: readonly string[]) => Promise<void>>(async () => {}),
    agentWrites: { reload: vi.fn<() => void>() },
  }
  const hook = renderHook(useExternalMerge, { props })
  return { ...props, props, hook, core, editor }
}

const unchanged =
  (...ids: string[]) =>
  async () => ({ retitled: [], unchanged: ids })

describe('useExternalMerge', () => {
  it("leaves the open note's editor alone when the write did not change the note", async () => {
    const m = merging(unchanged('n1'))
    window.dispatchEvent(dbChanged())
    await settle()
    expect(m.core.mergeStored).toHaveBeenCalledOnce()
    expect(m.core.open).not.toHaveBeenCalled()
    expect(m.editor.takeState).not.toHaveBeenCalled()
    expect(m.refresh).toHaveBeenCalledOnce()
    expect(m.agentWrites.reload).toHaveBeenCalledOnce()
  })

  it("hands the open note's editor what the write changed", async () => {
    const m = merging(unchanged('n2'))
    window.dispatchEvent(dbChanged())
    await settle()
    expect(m.core.open).toHaveBeenCalledWith('n1', VECTOR)
    expect(m.editor.takeState).toHaveBeenCalledWith(STATE)
  })

  it('shows a title the write gave the open note, though its body did not change', async () => {
    const m = merging(async () => ({
      retitled: [{ id: 'n1', title: 'Renamed' }],
      unchanged: ['n1'],
    }))
    window.dispatchEvent(dbChanged())
    await settle()
    expect(m.setTitle).toHaveBeenCalledWith('Renamed')
    expect(m.editor.takeState).not.toHaveBeenCalled()
  })

  it('patches the rows of the notes a write names instead of listing everything again', async () => {
    const m = merging(unchanged('n1'))
    window.dispatchEvent(dbChanged(['n2']))
    await settle()
    expect(m.patch).toHaveBeenCalledWith(m.core, ['n2'])
    expect(m.refresh).not.toHaveBeenCalled()
  })

  it('lists everything again when a write that arrived meanwhile names no notes', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const m = merging(async () => {
      await gate
      return { retitled: [], unchanged: ['n1'] }
    })
    window.dispatchEvent(dbChanged(['n2']))
    await settle()
    window.dispatchEvent(dbChanged(['n3']))
    window.dispatchEvent(dbChanged())
    release()
    await settle()
    await settle()
    expect(m.patch.mock.calls).toEqual([[m.core, ['n2']]])
    expect(m.refresh).toHaveBeenCalledOnce()
  })
})

it('offers a saved merge only after the open note takes in the changes', async () => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const m = merging(async () => {
    await gate
    return { retitled: [], unchanged: [] }
  })
  window.dispatchEvent(
    dbChanged(undefined, 'sync', [
      { noteId: 'n1', revisionId: 'v1' },
      { noteId: 'n2', revisionId: 'other' },
    ]),
  )
  await settle()
  expect(m.hook.current).toBeUndefined()
  release()
  await settle()
  expect(m.editor.takeState).toHaveBeenCalledOnce()
  expect(m.refresh).toHaveBeenCalledOnce()
  const first = m.hook.current!
  expect(first.revisionId).toBe('v1')
  window.dispatchEvent(dbChanged(undefined, 'sync', [{ noteId: 'n1', revisionId: 'v2' }]))
  await settle()
  act(first.dismiss)
  expect(m.hook.current?.revisionId).toBe('v2')
  act(m.hook.current!.dismiss)
  expect(m.hook.current).toBeUndefined()
  m.hook.rerender({ ...m.props, selected: 'n2', inTrash: true })
  expect(m.hook.current).toBeUndefined()
  m.hook.rerender({ ...m.props, selected: 'n2' })
  expect(m.hook.current?.revisionId).toBe('other')
  m.hook.rerender({ ...m.props, selected: 'n2', core: {} as Core })
  expect(m.hook.current).toBeUndefined()
})

it('keeps the most recently updated notes in a large batch and skips malformed notices', async () => {
  const m = merging(unchanged('n1'))
  const merges = Array.from({ length: MAX_BODY_IDS }, (_, i) => ({
    noteId: 'n' + (i + 1),
    revisionId: 'v1',
  }))
  window.dispatchEvent(
    new CustomEvent('devot:db-changed', {
      detail: {
        origin: 'sync',
        merges: [
          ...merges,
          { noteId: 'n1', revisionId: 'v2' },
          { noteId: 'extra', revisionId: 'new' },
          { noteId: 'n1', revisionId: false },
          { noteId: 'n1', revisionId: '' },
          null,
        ],
      },
    }),
  )
  await settle()
  expect(m.hook.current?.revisionId).toBe('v2')
  m.hook.rerender({ ...m.props, selected: 'n2' })
  expect(m.hook.current).toBeUndefined()
  m.hook.rerender({ ...m.props, selected: 'extra' })
  expect(m.hook.current?.revisionId).toBe('new')
})

it('keeps the latest merge through a failed reload and ignores unrelated invalidations', async () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const m = merging(unchanged('n1'))
    m.refresh.mockRejectedValueOnce(new Error('E_BUSY'))
    window.dispatchEvent(dbChanged(undefined, 'sync', [{ noteId: 'n1', revisionId: 'old' }]))
    await vi.advanceTimersByTimeAsync(10)
    expect(m.hook.current).toBeUndefined()
    window.dispatchEvent(dbChanged(undefined, 'sync', [{ noteId: 'n1', revisionId: 'latest' }]))
    window.dispatchEvent(dbChanged(undefined, 'outside', [{ noteId: 'n1', revisionId: 'other' }]))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })
    expect(m.hook.current?.revisionId).toBe('latest')
    expect(m.refresh).toHaveBeenCalledTimes(2)
  } finally {
    warn.mockRestore()
    vi.useRealTimers()
  }
})

it('retires a superseded review even when the newer read and the list refresh both fail', async () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const m = merging(unchanged('n1'))
    const notify = (revisionId: string) =>
      window.dispatchEvent(dbChanged(undefined, 'sync', [{ noteId: 'n1', revisionId }]))
    notify('old')
    await act(async () => vi.advanceTimersByTimeAsync(10).then(() => {}))
    expect(m.hook.current?.revisionId).toBe('old')
    m.core.mergeStored.mockResolvedValueOnce({ retitled: [], unchanged: [], failed: ['n1'] })
    m.refresh.mockRejectedValueOnce(new Error('E_BUSY'))
    notify('new')
    await act(async () => vi.advanceTimersByTimeAsync(10).then(() => {}))
    expect(m.hook.current).toBeUndefined()
    await act(async () => vi.advanceTimersByTimeAsync(250).then(() => {}))
    expect(m.hook.current?.revisionId).toBe('new')
    expect(m.refresh).toHaveBeenCalledTimes(3)
  } finally {
    warn.mockRestore()
    vi.useRealTimers()
  }
})

it('withholds a failed held note and never repeats a dismissed review from the same batch', async () => {
  vi.useFakeTimers()
  try {
    const m = merging(async () => ({ retitled: [], unchanged: [], failed: ['unrelated'] }))
    m.core.mergeStored.mockResolvedValueOnce({ retitled: [], unchanged: [], failed: ['n1'] })
    window.dispatchEvent(
      dbChanged(undefined, 'sync', [
        { noteId: 'n1', revisionId: 'waiting' },
        { noteId: 'n2', revisionId: 'ready' },
      ]),
    )
    await act(async () => vi.advanceTimersByTimeAsync(10).then(() => {}))
    expect(m.core.open).not.toHaveBeenCalled()
    expect(m.editor.takeState).not.toHaveBeenCalled()
    expect(m.refresh).toHaveBeenCalledOnce()
    expect(m.hook.current).toBeUndefined()
    m.hook.rerender({ ...m.props, selected: 'n2' })
    expect(m.hook.current?.revisionId).toBe('ready')
    act(m.hook.current!.dismiss)
    m.hook.rerender(m.props)
    await act(async () => vi.advanceTimersByTimeAsync(250).then(() => {}))
    expect(m.editor.takeState).toHaveBeenCalledWith(STATE)
    expect(m.hook.current?.revisionId).toBe('waiting')
    m.hook.rerender({ ...m.props, selected: 'n2' })
    expect(m.hook.current).toBeUndefined()
    await act(async () => vi.advanceTimersByTimeAsync(60000).then(() => {}))
    expect(m.core.mergeStored).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('bounds failed held note retries and offers only the latest merge after recovery on focus', async () => {
  vi.useFakeTimers()
  try {
    const m = merging(async () => ({ retitled: [], unchanged: [], failed: ['n1'] }))
    m.core.mergeStored.mockResolvedValueOnce({ retitled: [], unchanged: ['n1'] })
    const notify = (revisionId: string) =>
      window.dispatchEvent(dbChanged(undefined, 'sync', [{ noteId: 'n1', revisionId }]))
    notify('previous')
    await act(async () => vi.advanceTimersByTimeAsync(10).then(() => {}))
    expect(m.hook.current?.revisionId).toBe('previous')
    notify('interrupted')
    await act(async () => vi.advanceTimersByTimeAsync(10).then(() => {}))
    expect(m.hook.current).toBeUndefined()
    notify('latest')
    await act(async () => vi.advanceTimersByTimeAsync(60000).then(() => {}))
    expect(m.core.mergeStored).toHaveBeenCalledTimes(5)
    expect(m.hook.current).toBeUndefined()
    m.core.mergeStored.mockResolvedValueOnce({ retitled: [], unchanged: [] })
    window.dispatchEvent(new Event('focus'))
    await act(async () => vi.advanceTimersByTimeAsync(1).then(() => {}))
    expect(m.core.mergeStored).toHaveBeenCalledTimes(6)
    expect(m.hook.current?.revisionId).toBe('latest')
  } finally {
    vi.useRealTimers()
  }
})

it('recovers the entire list after a missed patch, folding in new events during backoff', async () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const m = merging(unchanged('n1'))
    m.patch.mockRejectedValueOnce(new Error('E_BUSY'))
    window.dispatchEvent(dbChanged(['n2']))
    await vi.advanceTimersByTimeAsync(10)
    window.dispatchEvent(dbChanged(['n3']))
    expect(m.core.mergeStored).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(250)
    expect(m.patch).toHaveBeenCalledOnce()
    expect(m.refresh).toHaveBeenCalledOnce()
    expect(m.agentWrites.reload).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith('W_EXTERNAL_RELOAD_FAILED')
  } finally {
    warn.mockRestore()
    vi.useRealTimers()
  }
})

it('bounds retries, catches up on focus and cancels pending retries on teardown', async () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const m = merging(unchanged('n1'))
    m.core.mergeStored.mockRejectedValue(new Error('E_BUSY'))
    window.dispatchEvent(dbChanged())
    await vi.advanceTimersByTimeAsync(60000)
    expect(m.core.mergeStored).toHaveBeenCalledTimes(4)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(1)
    expect(m.core.mergeStored).toHaveBeenCalledTimes(5)
    unmountAll()
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(60000)
    expect(m.core.mergeStored).toHaveBeenCalledTimes(5)
  } finally {
    warn.mockRestore()
    vi.useRealTimers()
  }
})
