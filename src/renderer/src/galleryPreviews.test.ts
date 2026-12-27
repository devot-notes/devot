// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, settle, unmountAll } from '../../../tests/support/render-hook'
import type { NoteSummary } from '../../core'
import {
  cardLabels,
  useCardPreviews,
  type CardPreviewLoader,
  type CardPreview,
} from './galleryPreviews'
import { setLocale } from './i18n'

afterEach(async () => {
  unmountAll()
  await setLocale('en')
})
const note = (id: string, bodyVersion = 1): NoteSummary => ({
  id,
  title: id,
  bookId: null,
  createdAt: 0,
  updatedAt: 0,
  pinned: false,
  tagIds: [],
  status: 'none',
  bodyVersion,
})
const text = (value: string): CardPreview => [{ type: 'text', value }]
const loaded = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, text(id)]))

it('only reads the newest viewport after a burst of scrolls, even when the first window was much larger', async () => {
  let finish!: (found: Record<string, CardPreview>) => void
  const load = vi
    .fn<CardPreviewLoader>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockImplementation(async (ids) => loaded(ids))
  const initial = Array.from({ length: 100 }, (_, i) => note('top' + i))
  const hook = renderHook((notes: NoteSummary[]) => useCardPreviews(load, notes), {
    props: initial,
  })
  for (let i = 0; i < 50; i++) hook.rerender([note('jump' + i)])
  expect(load).toHaveBeenCalledOnce()
  const first = load.mock.calls[0]![0]
  expect(first.length).toBeLessThanOrEqual(16)
  finish(loaded(first))
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
  expect(load).toHaveBeenLastCalledWith(['jump49'])
  expect(hook.current.get('jump49')).toEqual(text('jump49'))
})

it('never shows an earlier library’s thumbnail for the same ID and version', async () => {
  const load: CardPreviewLoader = async () => ({ same: text('private') })
  const other: CardPreviewLoader = async () => ({ same: text('other') })
  const notes = [note('same')]
  const hook = renderHook((loader: CardPreviewLoader) => useCardPreviews(loader, notes), {
    props: load,
  })
  await settle()
  expect(hook.current.get('same')).toEqual(text('private'))
  hook.rerender(other)
  expect(hook.current.has('same')).toBe(false)
  await settle()
  expect(hook.current.get('same')).toEqual(text('other'))
  hook.rerender(load)
  expect(hook.current.get('same')).toEqual(text('private'))
})

it('refreshes localized placeholders and keeps a completed preview when returning to the gallery', async () => {
  const load = vi.fn<CardPreviewLoader>(async () => ({ local: text(cardLabels().diagram) }))
  const notes = [note('local')]
  const mount = () => renderHook(() => useCardPreviews(load, notes), { props: undefined })
  const hook = mount()
  await settle()
  const previous = hook.current.get('local')
  await act(async () => setLocale('zh-hans'))
  await settle()
  expect(hook.current.get('local')).not.toEqual(previous)
  expect(hook.current.get('local')).toEqual(text(cardLabels().diagram))
  hook.unmount()
  expect(mount().current.get('local')).toEqual(text(cardLabels().diagram))
  expect(load).toHaveBeenCalledTimes(2)
})

it('does not read queued windows after leaving the gallery', async () => {
  let finish!: (found: Record<string, CardPreview>) => void
  const load = vi.fn<CardPreviewLoader>(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const hook = renderHook((notes: NoteSummary[]) => useCardPreviews(load, notes), {
    props: [note('a')],
  })
  hook.rerender([note('b')])
  hook.unmount()
  finish({ a: [] })
  await settle()
  expect(load).toHaveBeenCalledOnce()
})

it('finishes the entire window in small batches and only updates a changed card', async () => {
  const notes = Array.from({ length: 75 }, (_, i) => note('item' + i))
  const load = vi.fn<CardPreviewLoader>(async (ids) => loaded(ids))
  const hook = renderHook((rows: NoteSummary[]) => useCardPreviews(load, rows), { props: notes })
  await settle()
  expect(hook.current.size).toBe(75)
  expect(load.mock.calls.flatMap(([ids]) => ids)).toEqual(notes.map((n) => n.id))
  hook.rerender([note('item0', 2), ...notes.slice(1)])
  await settle()
  expect(load).toHaveBeenLastCalledWith(['item0'])
})

it('does not block later cards behind one unreadable batch or repeatedly retry it', async () => {
  const notes = Array.from({ length: 36 }, (_, i) => note('bad' + i))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const load = vi
      .fn<CardPreviewLoader>()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockImplementation(async (ids) => loaded(ids))
    const hook = renderHook(() => useCardPreviews(load, notes), { props: undefined })
    await settle()
    expect(load.mock.calls.flatMap(([ids]) => ids)).toEqual(notes.map((n) => n.id))
    expect(hook.current.get('bad35')).toEqual(text('bad35'))
    expect(warning).toHaveBeenCalledTimes(1)
  } finally {
    warning.mockRestore()
  }
})
