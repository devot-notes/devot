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

it('changes graph visibility from a settled snapshot without a fresh read', async () => {
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => sampleView)
  const { host: el } = mount({ linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) })
  await act(async () => {
    await Promise.resolve()
  })
  for (const title of ['Tag nodes', 'Unresolved links', 'Orphan notes']) {
    const row = [...el.querySelectorAll('label')].find((label) => label.textContent === title)!
    await act(async () => row.querySelector('input')!.click())
    expect(linkGraph).toHaveBeenLastCalledWith(expect.objectContaining({ reuseSnapshot: true }))
  }
  expect(linkGraph).toHaveBeenCalledTimes(4)
})

async function closeMounted() {
  await act(async () => root!.unmount())
  root = null
  host!.remove()
  host = null
}

async function enterFilter(el: HTMLElement, query: string) {
  const input = el.querySelector<HTMLInputElement>('.graph-search-input')!
  vi.useFakeTimers()
  try {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180)
    })
  } finally {
    vi.useRealTimers()
  }
}

it('restores a pinned keyboard focus, query, zoom and roving position after opening a note', async () => {
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => sampleView)
  const core = { linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) }
  const { host: el, onOpenNote } = mount(core)
  await act(async () => {
    await Promise.resolve()
  })
  await enterFilter(el, 'body:private-filter')
  const [first, second] = el.querySelectorAll<HTMLButtonElement>('.graph-a11y-list button')
  await act(async () => {
    first!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'f', bubbles: true, cancelable: true }),
    )
  })
  expect(linkGraph).toHaveBeenLastCalledWith(expect.objectContaining({ retainFocus: 'a' }))
  expect(onOpenNote).not.toHaveBeenCalled()
  expect(first!.getAttribute('aria-current')).toBe('true')
  const before = el.querySelector('.graph-zoom-pct')!.textContent
  await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Zoom In"]')!.click())
  const zoom = el.querySelector('.graph-zoom-pct')!.textContent
  expect(zoom).not.toBe(before)
  await act(async () => second!.click())
  await closeMounted()
  expect(JSON.stringify(localStorage)).not.toContain('private-filter')
  const { host: returned } = mount(core)
  await act(async () => {
    await Promise.resolve()
  })
  expect(linkGraph).toHaveBeenLastCalledWith(
    expect.objectContaining({
      query: 'body:private-filter',
      retainFocus: 'a',
      reuseSnapshot: false,
    }),
  )
  expect(returned.querySelector<HTMLInputElement>('.graph-search-input')?.value).toBe(
    'body:private-filter',
  )
  expect(returned.querySelector('.graph-zoom-pct')?.textContent).toBe(zoom)
  expect(returned.querySelector('.graph-a11y-list button[tabindex="0"]')?.textContent).toBe('Beta')
  await closeMounted()
  const { host: clean } = mount(core)
  await act(async () => {
    await Promise.resolve()
  })
  expect(clean.querySelector<HTMLInputElement>('.graph-search-input')?.value).toBe('')
})

it('does not restore searches into another workspace or over an explicit focus', async () => {
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => sampleView)
  const core = { linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) }
  for (const extra of [
    { workspaceBookIds: ['other'] },
    { workspaceBookIds: ['book'], initialFocus: 'b' },
  ]) {
    const { host: el } = mount(core, { workspaceBookIds: ['book'] })
    await act(async () => {
      await Promise.resolve()
    })
    await enterFilter(el, 'body:archived')
    await act(async () => el.querySelector<HTMLButtonElement>('.graph-a11y-list button')!.click())
    await closeMounted()
    const { host: returned } = mount(core, extra)
    await act(async () => {
      await Promise.resolve()
    })
    expect(returned.querySelector<HTMLInputElement>('.graph-search-input')?.value).toBe('')
    await closeMounted()
  }
})

it('pins visible keyboard evidence, distinguishes link direction and similarity and releases the focus', async () => {
  const linked = {
    ...sampleView,
    notes: [
      ...sampleView.notes,
      { ...sampleView.notes[1]!, id: 'c', title: 'Gamma' },
      { ...sampleView.notes[1]!, id: 'd', title: 'Delta' },
      { ...sampleView.notes[1]!, id: 'e', title: 'Epsilon' },
    ],
    edges: [
      sampleView.edges[0]!,
      { source: 2, target: 0, kind: 'link' as const, bidirectional: false },
      { source: 0, target: 3, kind: 'link' as const, bidirectional: true },
      { source: 0, target: 4, kind: 'semantic' as const, bidirectional: true, score: 0.83 },
    ],
    capped: true,
  }
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => linked)
  const { host: el, onOpenNote } = mount({
    linkGraph,
    semanticStatus: async () => ({ state: 'ready' }),
  })
  await act(async () => {
    await Promise.resolve()
  })
  await act(async () => el.querySelector<HTMLButtonElement>('button[aria-expanded=true]')!.click())
  const first = el.querySelector<HTMLButtonElement>('.graph-a11y-list button')!
  await act(async () => {
    first.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        cancelable: true,
        bubbles: true,
      }),
    )
  })
  const panel = el.querySelector<HTMLElement>('.graph-focus-panel')!
  expect(panel.textContent).toContain('Alpha')
  const evidence = [...panel.querySelectorAll('.local-graph-item')].map((row) => row.textContent)
  expect(evidence).toEqual(['BetaLink', 'GammaBacklink', 'DeltaMutual', 'EpsilonRelated 0.83'])
  expect(panel.textContent).toContain('Visible connections')
  expect(onOpenNote).not.toHaveBeenCalled()
  await act(async () =>
    panel.querySelector<HTMLButtonElement>('button[aria-label="Clear focus"]')!.click(),
  )
  expect(el.querySelector('.graph-focus-panel')).toBeNull()
})

it('finds visible paths locally, warns about partial results, and never claims global disconnection', async () => {
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => ({
    ...sampleView,
    capped: true,
  }))
  const { host: el, onOpenNote } = mount(
    { linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) },
    { initialFocus: 'b', workspaceBookIds: ['b1'] },
  )
  await act(async () => {
    await Promise.resolve()
  })
  const section = el.querySelector<HTMLElement>('.graph-path')!
  expect(section.querySelector('.graph-path-results')).toBeNull()
  const toggle = section.querySelector<HTMLButtonElement>('button[aria-expanded]')!
  await act(async () => toggle.click())
  expect(section.querySelector<HTMLInputElement>('input[aria-label="Start note"]')?.value).toBe(
    'Beta',
  )
  const input = section.querySelector<HTMLInputElement>('input[aria-label="End note"]')!
  await act(async () => input.focus())
  await act(async () =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    ),
  )
  const path = section.querySelector<HTMLElement>('.graph-path-results')!
  expect(path.textContent).toContain('1 link')
  expect(path.querySelector('.graph-path-direction')?.textContent).toBe('Backlink')
  expect([...path.querySelectorAll('li button')].map((b) => b.textContent)).toEqual([
    'Beta',
    'Alpha',
  ])
  await act(async () => section.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  expect(section.textContent).toContain('No path among the visible notes')
  expect(section.textContent).toContain('partial')
  expect(section.textContent).toContain('workspace')
  expect(onOpenNote).not.toHaveBeenCalled()
  expect(linkGraph).toHaveBeenCalledTimes(1)
  await act(async () => toggle.click())
  expect(section.querySelector('.graph-path-results')).toBeNull()
})

it('searches beyond the first page of eligible endpoints and keeps the graph filter on Escape', async () => {
  const data = {
    ...sampleView,
    notes: Array.from({ length: 100 }, (_, i) => ({
      ...sampleView.notes[0]!,
      id: 'id' + i,
      title: 'Page ' + (100 + i),
    })),
  }
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => data)
  const { host: el } = mount({ linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) })
  await act(async () => {
    await Promise.resolve()
  })
  await enterFilter(el, 'title:Page')
  const panel = el.querySelector<HTMLElement>('.graph-path')!
  await act(async () => panel.querySelector<HTMLButtonElement>('.graph-path-toggle')!.click())
  const start = panel.querySelector<HTMLInputElement>('input[aria-label="Start note"]')!
  await act(async () => start.focus())
  expect(panel.querySelectorAll('[role=option]')).toHaveLength(6)
  const press = async (key: string) =>
    act(async () => {
      start.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })
  await press('ArrowUp')
  await press('Enter')
  expect(start.value).toBe('Page 199')
  await press('ArrowDown')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      start,
      'page 145',
    )
    start.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(panel.querySelectorAll('[role=option]')).toHaveLength(1)
  await press('Escape')
  expect(start.value).toBe('Page 199')
  await press('Escape')
  expect(panel.querySelector('.graph-path-toggle')?.getAttribute('aria-expanded')).toBe('false')
  expect(el.querySelector<HTMLInputElement>('.graph-search-input')?.value).toBe('title:Page')
})

it('preserves manual zoom when the controls drawer opens and closes', async () => {
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => sampleView)
  const { host: el } = mount({ linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) })
  await act(async () => {
    await Promise.resolve()
  })
  const zoom = () => el.querySelector('.graph-zoom-pct')!.textContent
  const original = zoom()
  await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Zoom In"]')!.click())
  const magnified = zoom()
  expect(magnified).not.toBe(original)
  for (let i = 0; i < 2; i++) {
    await act(async () =>
      el.querySelector<HTMLButtonElement>('.graph-topbar button[aria-expanded]')!.click(),
    )
    expect(zoom()).toBe(magnified)
  }
  await act(async () => el.querySelector<HTMLButtonElement>('.graph-zoom-pct')!.click())
  expect(zoom()).toBe(original)
  expect(linkGraph).toHaveBeenCalledTimes(1)
})
