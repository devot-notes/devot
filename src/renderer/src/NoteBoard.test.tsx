// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { NoteBoard } from './NoteBoard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

it('keeps an undo action and the wider search available when the last card stops matching', () => {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onUndo = vi.fn<() => void>()
  const onRedo = vi.fn<() => void>()
  const onSearchAll = vi.fn<() => void>()
  const render = (canUndo: boolean) =>
    act(() =>
      root.render(
        <NoteBoard
          view="saved"
          title="Current"
          notes={[]}
          tags={new Map()}
          statuses={['none', 'active']}
          empty="search"
          onCreate={undefined}
          selected={undefined}
          selection={undefined}
          onSelection={() => {}}
          onSelect={() => {}}
          onSearchAll={onSearchAll}
          canUndo={canUndo}
          canRedo={!canUndo}
          onUndo={onUndo}
          onRedo={onRedo}
        />,
      ),
    )
  render(true)
  const undo = host.querySelector<HTMLButtonElement>('button[aria-label="Undo Move"]')!
  const redo = host.querySelector<HTMLButtonElement>('button[aria-label="Redo Move"]')!
  act(() => {
    undo.click()
    redo.click()
  })
  expect(onUndo).toHaveBeenCalledOnce()
  expect(onRedo).not.toHaveBeenCalled()
  render(false)
  act(() => {
    redo.click()
    host.querySelector<HTMLButtonElement>('.list-empty button')!.click()
  })
  expect(onRedo).toHaveBeenCalledOnce()
  expect(onSearchAll).toHaveBeenCalledOnce()
})

it('renders each scrolled column at its own offset while keeping a far selection mounted', () => {
  let measured: ResizeObserverCallback | undefined
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        measured = callback
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const notes = Array.from({ length: 10_000 }, (_, i) => ({
    id: String(i),
    title: 'Card ' + i,
    createdAt: 1,
    updatedAt: 1,
    bodyVersion: 1,
    pinned: false,
    status: i < 5000 ? ('none' as const) : ('active' as const),
    tagIds: [],
    bookId: null,
  }))
  try {
    act(() =>
      root.render(
        <NoteBoard
          view="all|"
          title="All Notes"
          notes={notes}
          tags={new Map()}
          statuses={['none', 'active']}
          selected="9999"
          selection={undefined}
          onCreate={undefined}
          onSelect={() => {}}
          onSelection={() => {}}
        />,
      ),
    )
    const columns = Array.from(host.querySelectorAll<HTMLElement>('.board-cards'))
    const card = (id: number) => host.querySelector<HTMLElement>('[data-note-id="' + id + '"]')
    const cards = Array.from(host.querySelectorAll<HTMLElement>('[data-note-id]'))
    expect(cards.length).toBeLessThan(70)
    expect(card(9999)).not.toBeNull()
    for (const column of columns) {
      Object.defineProperties(column, {
        clientHeight: { value: 600 },
        scrollHeight: { value: 300_000 },
      })
    }
    for (const row of cards)
      Object.defineProperty(row, 'getBoundingClientRect', { value: () => ({ height: 60 }) })
    const entries: ResizeObserverEntry[] = [...columns, ...cards].map((target) => ({
      target,
      contentRect: target.getBoundingClientRect(),
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: [],
    }))
    act(() => measured!(entries, {} as ResizeObserver))
    act(() => {
      columns[1]!.scrollTop = 60 * 3000
      columns[1]!.dispatchEvent(new Event('scroll'))
    })
    expect(card(8000)).not.toBeNull()
    expect(card(5000)).toBeNull()
    expect(card(3000)).toBeNull()
    expect(card(0)).not.toBeNull()
    expect(card(9999)).not.toBeNull()
    expect(host.querySelectorAll('[data-note-id]').length).toBeLessThan(70)
  } finally {
    vi.unstubAllGlobals()
  }
})
