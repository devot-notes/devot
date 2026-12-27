// @vitest-environment happy-dom
import { afterEach, it, expect, vi } from 'vitest'
import type { NoteSummary } from '../../core'
import { renderHook, settle, unmountAll } from '../../../tests/support/render-hook'
import { useDragTitle } from './dragTitles'
import { useHeadlines, type HeadlineLoader } from './headlines'
afterEach(unmountAll)

const notes = Array.from({ length: 5000 }, (_, i): NoteSummary => ({
  id: String(i),
  title: i === 0 ? 'Named' : '',
  status: 'none',
  bookId: null,
  createdAt: 1,
  updatedAt: 1,
  pinned: false,
  tagIds: [],
  bodyVersion: 1,
}))
const getNote = (id: string) => notes[Number(id)]
const ids = notes.map((n) => n.id)
const found = (keys: string[]) => Object.fromEntries(keys.map((id) => [id, 'Line ' + id]))
const visible = new Map([['1', 'Visible']])

it('loads thousands of offscreen drag names once in bounded batches without rendering the list again', async () => {
  const load = vi.fn<HeadlineLoader>(async (keys) => found(keys))
  let renders = 0
  const hook = renderHook(
    (selection: string[]) => {
      renders++
      return useDragTitle(load, selection, getNote, visible)
    },
    { props: ids },
  )
  await settle()
  expect(renders).toBe(1)
  const calls = load.mock.calls.map(([keys]) => keys)
  expect(calls.flat()).toEqual(ids.slice(2))
  expect(Math.max(...calls.map((c) => c.length))).toBeLessThanOrEqual(500)
  expect(hook.current('0')).toBe('Named')
  expect(hook.current('1')).toBe('Visible')
  expect(hook.current('4999')).toBe('Line 4999')
  hook.rerender(ids.slice(1))
  await settle()
  expect(load).toHaveBeenCalledTimes(calls.length)
})

it('stops reading drag names when the selection is cleared, ignoring late answers', async () => {
  let finish!: (result: Record<string, string>) => void
  const load = vi.fn<HeadlineLoader>(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const hook = renderHook(
    (selection: string[] | undefined) => useDragTitle(load, selection, getNote, visible),
    { props: ids as string[] | undefined },
  )
  await settle()
  hook.rerender(undefined)
  finish({ '2': 'Old' })
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  expect(hook.current('2')).toBe('Untitled')
})

it('retries a missing note on its next write without looping over a partial response', async () => {
  const load = vi
    .fn<HeadlineLoader>()
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ '2': 'Recovered' })
    .mockImplementation(() => new Promise(() => {}))
  const hook = renderHook((note: NoteSummary) => useHeadlines(load, [note]), { props: notes[2]! })
  await settle()
  expect(load).toHaveBeenCalledOnce()
  expect(hook.current.has('2')).toBe(false)
  hook.rerender({ ...notes[2]!, updatedAt: 2 })
  await settle()
  expect(hook.current.get('2')).toBe('Recovered')
})

it('does not keep asking for rows evicted from a large active result', async () => {
  const load = vi
    .fn<HeadlineLoader>()
    .mockImplementationOnce(async (keys) => found(keys))
    .mockImplementation(() => new Promise(() => {}))
  const hook = renderHook(() => useHeadlines(load, notes), { props: undefined })
  await settle()
  expect(load).toHaveBeenCalledOnce()
  expect(hook.current.size).toBe(4999)
})

it('ignores a previous loader and skips prefetch entirely for read-only drags', async () => {
  const load = vi.fn<HeadlineLoader>(async (keys) => found(keys))
  const hook = renderHook(
    (loader: HeadlineLoader | undefined) => useDragTitle(loader, ['2'], getNote, visible),
    { props: undefined as HeadlineLoader | undefined },
  )
  await settle()
  expect(load).not.toHaveBeenCalled()
  hook.rerender(load)
  await settle()
  expect(hook.current('2')).toBe('Line 2')
  hook.rerender(undefined)
  expect(hook.current('2')).toBe('Untitled')
})
