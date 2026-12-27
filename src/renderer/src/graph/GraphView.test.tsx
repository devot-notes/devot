// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphView as GraphData } from '../../../core/graph'
import type { Core } from '../core-client'
import { DB_CHANGED, NOTES_LOADED } from '../externalChanges'
import { GraphView } from './GraphView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sampleView: GraphData = {
  notes: [
    {
      id: 'a',
      title: 'Alpha',
      kind: 'note',
      x: 0,
      y: 0,
      links: 1,
      inLinks: 0,
      outLinks: 1,
      isOrphan: false,
      bookId: 'b1',
      status: 'active',
      tagIds: [],
      color: 'palette:blue',
    },
    {
      id: 'b',
      title: 'Beta',
      kind: 'note',
      x: 60,
      y: 0,
      links: 1,
      inLinks: 1,
      outLinks: 0,
      isOrphan: false,
      bookId: 'b1',
      status: 'none',
      tagIds: [],
      color: 'palette:blue',
    },
  ],
  links: [[0, 1]],
  edges: [
    { source: 0, target: 1, kind: 'link', bidirectional: false },
    { source: 0, target: 1, kind: 'semantic', bidirectional: true, score: 0.85 },
  ],
  linkCount: 1,
  semanticCount: 1,
  capped: false,
}

let host: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  localStorage.clear()
})

afterEach(async () => {
  if (root) await act(() => root!.unmount())
  root = null
  host?.remove()
  host = null
})

function mount(
  core: { linkGraph: unknown; semanticStatus: unknown },
  extra: Partial<Parameters<typeof GraphView>[0]> = {},
) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const onOpenNote = vi.fn<(id: string, options?: { newWindow?: boolean }) => void>()
  const onClose = vi.fn<() => void>()
  root = createRoot(host)
  act(() => {
    root!.render(
      <GraphView core={core as Core} onOpenNote={onOpenNote} onClose={onClose} {...extra} />,
    )
  })
  return { host, onOpenNote, onClose }
}

describe('GraphView', () => {
  it('loads graph data, renders counts, switches palette mode and toggles controls drawer', async () => {
    const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(() =>
      Promise.resolve(sampleView),
    )
    const semanticStatus = vi.fn<() => Promise<{ state: 'ready'; notes: number }>>(() =>
      Promise.resolve({ state: 'ready', notes: 2 }),
    )
    const { host: el, onOpenNote, onClose } = mount({ linkGraph, semanticStatus })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(linkGraph).toHaveBeenCalled()
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('2 notes')
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('1 link')
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('1 semantic')

    // Accessible note list opens note and closes graph view
    const btn = [...el.querySelectorAll('ul.graph-a11y-list button')].find(
      (b) => b.textContent === 'Beta',
    ) as HTMLButtonElement | undefined
    expect(btn).toBeDefined()
    await act(async () => {
      btn!.click()
    })
    expect(onClose).toHaveBeenCalled()
    expect(onOpenNote).toHaveBeenCalledWith('b', undefined)

    // Toggle controls drawer closed
    const controlsBtn = [...el.querySelectorAll('.graph-pill-btn')].find(
      (b) => b.getAttribute('aria-expanded') !== null,
    ) as HTMLButtonElement
    expect(el.querySelector('.graph-drawer')).not.toBeNull()
    await act(async () => {
      controlsBtn.click()
    })
    expect(el.querySelector('.graph-drawer')).toBeNull()
  })

  it('preserves zoom level after clicking Zoom In and reuses snapshot for palette changes', async () => {
    const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(() =>
      Promise.resolve(structuredClone(sampleView)),
    )
    const semanticStatus = vi.fn<() => Promise<{ state: 'ready'; notes: number }>>(() =>
      Promise.resolve({ state: 'ready', notes: 2 }),
    )
    const { host: el } = mount({ linkGraph, semanticStatus })

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const zoomReset = el.querySelector('.graph-zoom-pct') as HTMLButtonElement
    const before = zoomReset.textContent
    const zoomIn = [...el.querySelectorAll('.graph-hud-zoom button')].at(-1) as HTMLButtonElement
    await act(async () => {
      zoomIn.click()
    })
    expect(zoomReset.textContent).not.toBe(before)

    const zoomed = zoomReset.textContent
    // Switching palette reuses the cached snapshot instead of forcing a full semantic rescan
    const quietBtn = [...el.querySelectorAll('.graph-palette-seg button')][0] as HTMLButtonElement
    await act(async () => {
      quietBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    const lastCall = linkGraph.mock.calls.at(-1)?.[0] as { reuseSnapshot?: boolean } | undefined
    expect(lastCall?.reuseSnapshot).toBe(true)
    expect(zoomReset.textContent).toBe(zoomed)
  })

  it('drops stale responses when a newer request supersedes an older one', async () => {
    let resolveFirst!: (v: GraphData) => void
    const first = new Promise<GraphData>((r) => {
      resolveFirst = r
    })
    const second: GraphData = {
      ...sampleView,
      notes: [sampleView.notes[0]!],
      links: [],
      edges: [],
      linkCount: 0,
      semanticCount: 0,
    }
    const linkGraph = vi
      .fn<(...args: unknown[]) => Promise<GraphData>>()
      .mockReturnValueOnce(first)
      .mockReturnValue(Promise.resolve(second))
    const semanticStatus = vi.fn<() => Promise<{ state: 'ready'; notes: number }>>(() =>
      Promise.resolve({ state: 'ready', notes: 2 }),
    )
    const { host: el } = mount({ linkGraph, semanticStatus })

    // Wait for semanticStatus to resolve so the initial linkGraph request is dispatched
    await act(async () => {
      await Promise.resolve()
    })

    // Trigger a second request by switching palette to Quiet
    const quietBtn = [...el.querySelectorAll('.graph-palette-seg button')][0] as HTMLButtonElement
    await act(async () => {
      quietBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('1 note')

    // Now resolve the stale first request; UI must keep the newer 1-note view
    await act(async () => {
      resolveFirst(sampleView)
      await Promise.resolve()
    })
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('1 note')
  })

  it('shows an alert when the graph fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(() =>
      Promise.reject(new Error('E_TEST')),
    )
    const semanticStatus = vi.fn<() => Promise<{ state: 'unavailable' }>>(() =>
      Promise.resolve({ state: 'unavailable' }),
    )
    const { host: el } = mount({ linkGraph, semanticStatus })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    linkGraph.mockResolvedValueOnce({ ...sampleView, capped: true })
    const retry = el.querySelector<HTMLButtonElement>('[role="alert"] button')
    expect(retry).not.toBeNull()
    await act(async () => retry!.click())
    expect(el.querySelector('[role="alert"]')).toBeNull()
    const narrow = el.querySelector<HTMLButtonElement>('button.graph-capped')
    expect(narrow).not.toBeNull()
    narrow!.click()
    expect(document.activeElement).toBe(el.querySelector('.graph-search-input'))
    warn.mockRestore()
  })

  it('does not reuse the snapshot for a palette change while a DB_CHANGED read is in flight', async () => {
    // The first read lands; the one DB_CHANGED starts stays pending.
    const linkGraph = vi
      .fn<(...args: unknown[]) => Promise<GraphData>>()
      .mockResolvedValueOnce(sampleView)
      .mockReturnValueOnce(new Promise<GraphData>(() => {}))
      .mockResolvedValue(sampleView)
    const semanticStatus = vi.fn<() => Promise<{ state: 'ready'; notes: number }>>(() =>
      Promise.resolve({ state: 'ready', notes: 2 }),
    )
    const { host: el } = mount({ linkGraph, semanticStatus })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_CHANGED))
      await Promise.resolve()
    })
    const other = [...el.querySelectorAll('.graph-palette-seg button')].find(
      (b) => b.getAttribute('aria-pressed') === 'false',
    ) as HTMLButtonElement
    await act(async () => {
      other.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    const reuse = linkGraph.mock.calls.map(
      (c) => (c[0] as { reuseSnapshot?: boolean }).reuseSnapshot,
    )
    expect(reuse.length).toBeGreaterThanOrEqual(3)
    expect(reuse.slice(1)).not.toContain(true)
  })

  it('reads fresh when semantic indexing becomes ready', async () => {
    const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(() =>
      Promise.resolve(sampleView),
    )
    let state: 'indexing' | 'ready' = 'indexing'
    const semanticStatus = vi.fn<() => Promise<{ state: 'indexing' | 'ready'; notes: number }>>(
      () => Promise.resolve({ state, notes: 2 }),
    )
    mount({ linkGraph, semanticStatus })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const before = linkGraph.mock.calls.length
    state = 'ready'
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    const later = linkGraph.mock.calls.slice(before)
    expect(later.length).toBeGreaterThan(0)
    expect(later.at(-1)?.[0]).toMatchObject({ reuseSnapshot: false })
  })

  it('recovers a failed graph when NOTES_LOADED arrives', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const linkGraph = vi
      .fn<(...args: unknown[]) => Promise<GraphData>>()
      .mockRejectedValueOnce(new Error('E_TEST'))
      .mockResolvedValue(sampleView)
    const semanticStatus = vi.fn<() => Promise<{ state: 'unavailable' }>>(() =>
      Promise.resolve({ state: 'unavailable' }),
    )
    const { host: el } = mount({ linkGraph, semanticStatus })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    await act(async () => {
      window.dispatchEvent(new CustomEvent(NOTES_LOADED))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('2 notes')
    warn.mockRestore()
  })
})

it('coalesces rapid slider changes before requesting another layout', async () => {
  const linkGraph = vi
    .fn<(...args: unknown[]) => Promise<GraphData>>()
    .mockResolvedValue(sampleView)
  const { host: el } = mount({ linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) })
  await act(async () => {
    await Promise.resolve()
  })
  const slider = el.querySelector<HTMLInputElement>('.graph-slider')!
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  vi.useFakeTimers()
  try {
    for (const value of ['1.1', '1.2', '1.3']) {
      await act(async () => {
        set.call(slider, value)
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    expect(linkGraph).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(linkGraph).toHaveBeenCalledTimes(2)
    expect(linkGraph.mock.calls[1]?.[0]).toMatchObject({
      forces: { center: 1.3 },
      reuseSnapshot: true,
    })
  } finally {
    vi.useRealTimers()
  }
})
