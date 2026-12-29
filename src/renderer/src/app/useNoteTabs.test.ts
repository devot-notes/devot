// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'
import { restoreLocalStorage, useMemoryLocalStorage } from '../../../../tests/support/local-storage'
import { useNoteTabs } from './useNoteTabs'
import type { ViewState } from './useLibraryView'

beforeEach(useMemoryLocalStorage)
afterEach(() => {
  unmountAll()
  restoreLocalStorage()
})
const a = '0192a6f0-0000-7000-8000-00000000000a'
const b = '0192a6f0-0000-7000-8000-00000000000b'
const c = '0192a6f0-0000-7000-8000-00000000000c'
function props(selected: string, scope?: string) {
  const notes = [
    { id: a, bookId: a },
    { id: b, bookId: a },
    { id: c, bookId: c },
  ]
  const view = {
    liveById: new Map(notes.map((n) => [n.id, n])),
    workspaceNode: scope ? { id: scope } : undefined,
    workspaceIds: scope ? new Set([scope]) : undefined,
  } as unknown as ViewState
  return { selected, view }
}
it('restores only this workspace and swaps the read-only side after an open succeeds', async () => {
  const select = vi.fn<(id: string) => Promise<boolean>>(async () => true)
  const hook = renderHook(
    ({ selected, view }: ReturnType<typeof props>) =>
      useNoteTabs('main', view, selected, true, select, async () => {}),
    { props: props(a, a), strict: true },
  )
  act(() => hook.current.openBeside(b))
  expect(hook.current.reference?.id).toBe(b)
  expect(hook.current.notes.map((n) => n.id)).toEqual([a, b])
  select.mockResolvedValueOnce(false)
  await act(async () => {
    await hook.current.close(a)
  })
  expect(hook.current.notes.map((n) => n.id)).toEqual([a, b])
  hook.rerender(props(b, a))
  expect(hook.current.reference?.id).toBe(a)
  hook.rerender(props(c, c))
  expect(hook.current.notes).toEqual([])
  expect(hook.current.reference).toBeUndefined()
  act(() => hook.current.openBeside(b))
  expect(hook.current.notes).toEqual([])
  hook.rerender(props(b, a))
  expect(hook.current.reference?.id).toBe(a)
  act(() => hook.current.closeReference())
  expect(hook.current.reference).toBeUndefined()
})

it('keeps the current note on explicit tab open, cancels failed opens, closes the editor with the last tab', async () => {
  const select = vi
    .fn<(id: string) => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const hook = renderHook(
    ({ selected, view }: ReturnType<typeof props>) =>
      useNoteTabs('main', view, selected, true, select, close),
    { props: props(a) },
  )
  await act(() => hook.current.openTab(b))
  expect(hook.current.notes).toEqual([])
  await act(() => hook.current.openTab(b))
  hook.rerender(props(b))
  expect(hook.current.notes.map((n) => n.id)).toEqual([a, b])
  await act(() => hook.current.close(a))
  await act(() => hook.current.close(b))
  expect(close).toHaveBeenCalledOnce()
  expect(hook.current.notes).toEqual([])
})
it('forgets vanished tabs before a later restore and does not overwrite a workspace while loading', async () => {
  const hook = renderHook(
    ({ selected, view, ready }: ReturnType<typeof props> & { ready: boolean }) =>
      useNoteTabs(
        'main',
        view,
        selected,
        ready,
        async () => true,
        async () => {},
      ),
    { props: { ...props(a), ready: true } },
  )
  await act(() => hook.current.openTab(a))
  const key = hook.current.key
  expect(localStorage.getItem(key)).toContain(a)
  const missing = props(b)
  missing.view.liveById = new Map()
  hook.rerender({ ...missing, ready: false })
  expect(localStorage.getItem(key)).toContain(a)
  hook.rerender({ ...missing, ready: true })
  expect(localStorage.getItem(key)).toBeNull()
})
