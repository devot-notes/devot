// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteSummary } from '../../core'
import { NoteList } from './NoteList'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const note = (id: string, pinned = false): NoteSummary => ({
  id,
  title: `Note ${id}`,
  createdAt: 0,
  updatedAt: 0,
  bodyVersion: 1,
  bookId: null,
  status: 'active',
  pinned,
  tagIds: [],
})

let root: Root
let host: HTMLElement
let onSelect: ReturnType<typeof vi.fn<(id: string) => void>>

beforeEach(async () => {
  onSelect = vi.fn<(id: string) => void>()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root.render(
      <NoteList
        view="all"
        title="All Notes"
        pinned={[note('p', true)]}
        notes={[note('a'), note('b')]}
        tags={new Map()}
        selected="b"
        onSelect={onSelect}
        onCreate={undefined}
      />,
    ),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const row = (id: string) => document.querySelector<HTMLElement>(`[data-note-id="${id}"]`)!
const header = () => document.querySelector<HTMLElement>('[data-section="section:others"]')!
const fire = (el: Element, type: string) =>
  act(async () => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }))
  })

describe('a press on a row', () => {
  it('opens its row when the release lands elsewhere in the list, as the row moved away', async () => {
    await fire(row('a'), 'mousedown')
    await fire(header(), 'mouseup')
    expect(onSelect).toHaveBeenCalledWith('a')
  })

  it('that ends in a drag opens nothing on a later click on a section header', async () => {
    await fire(row('a'), 'mousedown')
    await act(async () => {
      const drag = new Event('dragstart', { bubbles: true, cancelable: true })
      const data = new DataTransfer()
      // This DOM draws no drag images.
      data.setDragImage = () => undefined
      Object.defineProperty(drag, 'dataTransfer', { value: data })
      row('a').dispatchEvent(drag)
    })
    await fire(header(), 'mousedown')
    await fire(header(), 'mouseup')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('released outside the list opens nothing on a later click on a section header', async () => {
    await fire(row('a'), 'mousedown')
    await fire(document.body, 'mouseup')
    await fire(header(), 'mousedown')
    await fire(header(), 'mouseup')
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('windowed row height estimation', () => {
  it('keeps all uniform rows from the initial ResizeObserver batch when a section header is also measured', async () => {
    let observerCb: ResizeObserverCallback | undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          observerCb = cb
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const box = document.createElement('div')
    document.body.append(box)
    const freshRoot = createRoot(box)
    const many = Array.from({ length: 80 }, (_, i) => note(`n${i}`))
    try {
      await act(async () =>
        freshRoot.render(
          <NoteList
            view="all"
            title="All Notes"
            pinned={[note('p0', true)]}
            notes={many}
            tags={new Map()}
            selected="p0"
            onSelect={onSelect}
            onCreate={undefined}
          />,
        ),
      )
      const items = Array.from(box.querySelectorAll<HTMLElement>('[data-note-id], [data-section]'))
      expect(items.length).toBeGreaterThan(5)
      const entries = items.map((target) => {
        const isSection = target.dataset['section'] !== undefined
        Object.defineProperty(target, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({ height: isSection ? 28 : 60 }),
        })
        return { target } as unknown as ResizeObserverEntry
      })
      await act(async () => {
        observerCb?.(entries, {} as ResizeObserver)
      })
      // Unmeasured trailing rows should use an estimate close to 60px (not ~44px from dropping uniform rows).
      const unmeasuredCount = 81 - items.length
      const spacer = box.querySelector<HTMLElement>('.rows-spacer')
      const spacerHeight = parseFloat(spacer?.style.height ?? '0')
      expect(spacerHeight).toBeGreaterThan(unmeasuredCount * 54)
    } finally {
      await act(async () => freshRoot.unmount())
      box.remove()
      vi.unstubAllGlobals()
    }
  })
})

it('measures a different long view afresh instead of using heights from rows that left', async () => {
  let observerCb: ResizeObserverCallback | undefined
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        observerCb = cb
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const box = document.createElement('div')
  document.body.append(box)
  const freshRoot = createRoot(box)
  const draw = async (view: string) => {
    const many = Array.from({ length: 10_000 }, (_, i) => note(view + i))
    await act(async () =>
      freshRoot.render(
        <NoteList
          view={view}
          title="All Notes"
          pinned={[]}
          notes={many}
          tags={new Map()}
          selected={undefined}
          onSelect={onSelect}
          onCreate={undefined}
        />,
      ),
    )
  }
  try {
    await draw('first')
    const items = [...box.querySelectorAll<HTMLElement>('[data-note-id]')]
    const outer = items[0]!.parentElement!
    Object.defineProperty(outer, 'clientHeight', { value: 450 })
    const entries = [outer, ...items].map((element) => {
      Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ height: 300 }),
      })
      return { target: element } as unknown as ResizeObserverEntry
    })
    await act(async () => observerCb?.(entries, {} as ResizeObserver))
    expect(box.querySelectorAll('[data-note-id]').length).toBeLessThan(10)
    await draw('other')
    const rows = box.querySelectorAll('[data-note-id]')
    expect(rows.length).toBeGreaterThanOrEqual(20)
    expect(rows.length).toBeLessThan(70)
  } finally {
    await act(async () => freshRoot.unmount())
    box.remove()
    vi.unstubAllGlobals()
  }
})

it('keeps focus and reads fresh rows when edits preserve order or move section boundaries', async () => {
  const tags = new Map()
  const pinned = [note('p', true)]
  let notes = Array.from({ length: 500 }, (_, i) => note('a' + i))
  const draw = async () =>
    act(async () =>
      root.render(
        <NoteList
          view="all"
          title="All Notes"
          pinned={pinned}
          notes={notes}
          tags={tags}
          selected="a499"
          onSelect={onSelect}
          onCreate={undefined}
        />,
      ),
    )
  await draw()
  const end = row('a499')
  await act(async () => end.focus())
  notes = notes.slice()
  notes[499] = { ...notes[499]!, title: 'Renamed' }
  await draw()
  expect(row('a499')).toBe(end)
  expect(document.activeElement).toBe(end)
  expect(end.textContent).toContain('Renamed')
  expect(host.querySelectorAll('[data-note-id]').length).toBeLessThan(50)
  const first = notes[0]!
  notes = notes.slice(1)
  await act(async () =>
    root.render(
      <NoteList
        view="all"
        title="All Notes"
        pinned={[...pinned, { ...first, pinned: true }]}
        notes={notes}
        tags={tags}
        selected="a499"
        onSelect={onSelect}
        onCreate={undefined}
      />,
    ),
  )
  expect(row('a0').nextElementSibling).toBe(header())
  expect(document.activeElement).toBe(end)
  await act(async () => {
    end.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    )
  })
  expect(onSelect).toHaveBeenCalledWith('a498')
})

it('sizes the first measurement and detail request to the viewport while keeping a distant selection', async () => {
  const viewport = vi.spyOn(window, 'innerHeight', 'get')
  const notes = Array.from({ length: 50_000 }, (_, i) => note('cold' + i))
  try {
    for (const [height, minimum, maximum] of [
      [600, 20, 26],
      [900, 27, 34],
      [1800, 40, 43],
    ] as const) {
      viewport.mockReturnValue(height)
      const details = vi.fn<(ids: string[]) => Promise<Record<string, never>>>(async () => ({}))
      await act(async () =>
        root.render(
          <NoteList
            key={height}
            view="all"
            title="All Notes"
            pinned={[]}
            notes={notes}
            tags={new Map()}
            selected="cold49999"
            details={details}
            onSelect={onSelect}
            onCreate={undefined}
          />,
        ),
      )
      const rendered = Array.from(
        host.querySelectorAll<HTMLElement>('[data-note-id]'),
        (item) => item.dataset['noteId'],
      )
      expect(rendered.length).toBeGreaterThanOrEqual(minimum)
      expect(rendered.length).toBeLessThanOrEqual(maximum)
      expect(rendered[0]).toBe('cold0')
      expect(rendered.slice(-3)).toEqual(['cold49997', 'cold49998', 'cold49999'])
      expect(details).toHaveBeenCalledTimes(1)
      expect(details).toHaveBeenCalledWith(rendered)
    }
  } finally {
    viewport.mockRestore()
  }
})
