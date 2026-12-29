// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphView as GraphData } from '../../../core/graph'
import type { Core } from '../core-client'
import { DEFAULT_GLOBAL_SETTINGS, saveGlobalGraphSettings } from './settings'
import { DB_CHANGED, NOTES_LOADED } from '../externalChanges'
import { GraphView } from './GraphView'
import { watchCompositions } from '../ime'
import * as clipboard from '../clipboard'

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
  core: {
    linkGraph: unknown
    semanticStatus: unknown
    linkSource?: unknown
    headlines?: unknown
    missingLinkSource?: unknown
    repairGraphLink?: unknown
    undoGraphRepair?: unknown
    reviewGraphLink?: unknown
    appendGraphLink?: unknown
    undoGraphLink?: unknown
    compareGraphNotes?: unknown
    graphRoute?: unknown
  },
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

it('releases only its own snapshot when leaving a graph and uses a new owner on return', async () => {
  const releaseGraphSnapshot = vi
    .fn<(owner: number) => Promise<void>>()
    .mockRejectedValueOnce(new Error('E_CORE_CLOSED'))
    .mockResolvedValue(undefined)
  const linkGraph = vi.fn<(request: { snapshotOwner: number }) => Promise<GraphData>>(
    async () => sampleView,
  )
  const core = {
    releaseGraphSnapshot,
    linkGraph,
    semanticStatus: async () => ({ state: 'unavailable' }),
  }
  const { host: el } = mount(core)
  await act(async () => {
    await Promise.resolve()
  })
  const first = linkGraph.mock.calls[0]![0].snapshotOwner
  expect(first).toBeGreaterThan(0)
  const quiet = el.querySelector<HTMLButtonElement>('.graph-palette-seg button')!
  await act(async () => quiet.click())
  expect(linkGraph.mock.calls.at(-1)![0].snapshotOwner).toBe(first)
  expect(releaseGraphSnapshot).not.toHaveBeenCalled()
  await closeMounted()
  expect(releaseGraphSnapshot).toHaveBeenCalledExactlyOnceWith(first)
  mount(core)
  await act(async () => {
    await Promise.resolve()
  })
  expect(linkGraph.mock.calls.at(-1)![0].snapshotOwner).not.toBe(first)
})

it('coalesces database bursts, survives a failed refresh and retries on the next note load', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    let reject!: (error: Error) => void
    const blocked = new Promise<GraphData>((_, fail) => {
      reject = fail
    })
    const linkGraph = vi
      .fn<(request: { reuseSnapshot: boolean }) => Promise<GraphData>>()
      .mockResolvedValueOnce(sampleView)
      .mockReturnValueOnce(blocked)
      .mockRejectedValueOnce(new Error('E_DB_LOCKED'))
      .mockResolvedValue(sampleView)
    const { host: el } = mount({
      linkGraph,
      semanticStatus: async () => ({ state: 'unavailable' }),
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(linkGraph).toHaveBeenCalledTimes(1)
    await act(async () => {
      for (let i = 0; i < 80; i++) window.dispatchEvent(new CustomEvent(DB_CHANGED))
    })
    expect(linkGraph).toHaveBeenCalledTimes(2)
    expect(el.querySelector('[role="alert"]')).toBeNull()
    await act(async () => reject(new Error('E_OLD_READ')))
    expect(linkGraph).toHaveBeenCalledTimes(3)
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    expect(warn).not.toHaveBeenCalledWith('W_GRAPH_FAILED', 'E_OLD_READ')
    await act(async () => {
      window.dispatchEvent(new CustomEvent(NOTES_LOADED))
    })
    expect(linkGraph).toHaveBeenCalledTimes(4)
    expect(linkGraph.mock.calls.every(([arg]) => !arg.reuseSnapshot)).toBe(true)
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(el.querySelector('.graph-hud-stats')?.textContent).toContain('2 notes')
  } finally {
    warn.mockRestore()
  }
})

it('drops a queued refresh after leaving the graph', async () => {
  let done!: (view: GraphData) => void
  const blocked = new Promise<GraphData>((resolve) => {
    done = resolve
  })
  const linkGraph = vi
    .fn<() => Promise<GraphData>>()
    .mockReturnValueOnce(blocked)
    .mockResolvedValue(sampleView)
  mount({ linkGraph, semanticStatus: async () => ({ state: 'unavailable' }) })
  await act(async () => {
    await Promise.resolve()
  })
  await act(async () => {
    window.dispatchEvent(new CustomEvent(DB_CHANGED))
  })
  await closeMounted()
  await act(async () => done(sampleView))
  expect(linkGraph).toHaveBeenCalledTimes(1)
})

it('loads explicit links immediately with the semantic layer off and ignores later status changes', async () => {
  saveGlobalGraphSettings({ ...DEFAULT_GLOBAL_SETTINGS, showSemantic: false })
  let finish!: (value: { state: 'ready' }) => void
  const slow = new Promise<{ state: 'ready' }>((resolve) => {
    finish = resolve
  })
  const semanticStatus = vi
    .fn<() => Promise<unknown>>()
    .mockReturnValueOnce(slow)
    .mockResolvedValue({ state: 'indexing' })
  const linkGraph = vi.fn<() => Promise<GraphData>>(async () => sampleView)
  mount({ linkGraph, semanticStatus })
  await act(async () => {
    await Promise.resolve()
  })
  expect(linkGraph).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ showSemantic: false }),
  )
  await act(async () => finish({ state: 'ready' }))
  await act(async () => {
    for (let i = 0; i < 50; i++) window.dispatchEvent(new Event('focus'))
  })
  expect(semanticStatus.mock.calls.length).toBeLessThanOrEqual(3)
  expect(linkGraph).toHaveBeenCalledTimes(1)
})

it('reveals explicit links when status stalls and refreshes once with semantic evidence when ready', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    let finish!: (value: { state: 'ready' }) => void
    const slow = new Promise<{ state: 'ready' }>((resolve) => {
      finish = resolve
    })
    const linkGraph = vi.fn<() => Promise<GraphData>>(async () => sampleView)
    mount({ linkGraph, semanticStatus: () => slow })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(linkGraph).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ showSemantic: false }),
    )
    await act(async () => finish({ state: 'ready' }))
    expect(linkGraph).toHaveBeenCalledTimes(2)
    expect(linkGraph).toHaveBeenLastCalledWith(
      expect.objectContaining({ showSemantic: true, reuseSnapshot: false }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(linkGraph).toHaveBeenCalledTimes(2)
    await closeMounted()
  } finally {
    vi.useRealTimers()
  }
})

it('allows a fresh status probe on focus after a stalled probe and ignores the late answer', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    let finish!: (value: { state: 'locked' }) => void
    const pending = new Promise<{ state: 'locked' }>((resolve) => {
      finish = resolve
    })
    const semanticStatus = vi
      .fn<() => Promise<unknown>>()
      .mockReturnValueOnce(pending)
      .mockResolvedValue({ state: 'ready' })
    const linkGraph = vi.fn<() => Promise<GraphData>>(async () => sampleView)
    mount({ linkGraph, semanticStatus })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(linkGraph).toHaveBeenCalledTimes(1)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(semanticStatus).toHaveBeenCalledTimes(2)
    expect(linkGraph).toHaveBeenLastCalledWith(expect.objectContaining({ showSemantic: true }))
    await act(async () => finish({ state: 'locked' }))
    expect(linkGraph).toHaveBeenCalledTimes(2)
    await closeMounted()
  } finally {
    vi.useRealTimers()
  }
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
  const source = {
    noteId: 'a',
    targetId: 'b',
    bookId: 'b1',
    bodyVersion: 4,
    at: 12,
    before: 'See ',
    label: 'Original',
    after: ' here',
  }
  const linkSource = vi.fn<() => Promise<typeof source>>(async () => source)
  const { host: el, onOpenNote } = mount(
    { linkGraph, linkSource, semanticStatus: async () => ({ state: 'unavailable' }) },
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
  expect(
    [...path.querySelectorAll('li .graph-path-step > button:first-child')].map(
      (b) => b.textContent,
    ),
  ).toEqual(['Beta', 'Alpha'])
  expect(linkSource).not.toHaveBeenCalled()
  const copy = [...path.querySelectorAll('button')].find(
    (item) => item.textContent === 'Copy path as Markdown',
  )!
  const write = vi.spyOn(clipboard, 'writeClipboardText').mockResolvedValue(undefined)
  try {
    await act(async () => copy.click())
    expect(write).toHaveBeenCalledWith('1. [Beta](devot://note/b)\n2. ← [Alpha](devot://note/a)')
    expect(copy.textContent).toBe('Copied')
    expect(linkSource).not.toHaveBeenCalled()
  } finally {
    write.mockRestore()
  }
  const inspect = path.querySelector<HTMLButtonElement>('.graph-inspect')!
  await act(async () => inspect.click())
  expect(linkSource).toHaveBeenCalledWith('a', 'b', ['b1'])
  expect(path.querySelector('.graph-source')?.textContent).toContain('See Original here')
  expect(inspect.getAttribute('aria-expanded')).toBe('true')
  await act(async () => inspect.click())
  expect(path.querySelector('.graph-source')).toBeNull()
  await act(async () => section.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  expect(section.textContent).toContain('No path among the visible notes')
  expect(section.textContent).toContain('partial')
  expect(section.textContent).toContain('workspace')
  expect(onOpenNote).not.toHaveBeenCalled()
  expect(linkGraph).toHaveBeenCalledTimes(1)
  await act(async () => toggle.click())
  expect(section.querySelector('.graph-path-results')).toBeNull()
})

it('leaves the graph query and controls alone when Escape belongs to an input method', async () => {
  const { host: el } = mount({
    linkGraph: async () => sampleView,
    semanticStatus: async () => ({ state: 'unavailable' }),
  })
  await enterFilter(el, 'title:Alpha')
  const input = el.querySelector<HTMLInputElement>('.graph-search-input')!
  const escape = async (keyCode: number) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      keyCode,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      input.dispatchEvent(event)
    })
    return event.defaultPrevented
  }
  const stop = watchCompositions(window, () => 0)
  try {
    const cancelled = await escape(229)
    expect(input.value).toBe('title:Alpha')
    expect(cancelled).toBe(false)
    input.dispatchEvent(new Event('compositionend', { bubbles: true }))
    expect(await escape(27)).toBe(false)
    expect(input.value).toBe('title:Alpha')
    expect(await escape(27)).toBe(true)
    expect(input.value).toBe('')
    expect(await escape(229)).toBe(false)
    expect(el.querySelector('.graph-drawer')).not.toBeNull()
    expect(await escape(27)).toBe(true)
    expect(el.querySelector('.graph-drawer')).toBeNull()
  } finally {
    stop()
  }
})

it('leaves path choices open and unchanged on composition keys, including a bubbling Escape', async () => {
  const { host: el } = mount({
    linkGraph: async () => sampleView,
    semanticStatus: async () => ({ state: 'unavailable' }),
  })
  await act(async () => {
    await Promise.resolve()
  })
  const toggle = el.querySelector<HTMLButtonElement>('.graph-path-toggle')!
  await act(async () => toggle.click())
  const input = el.querySelector<HTMLInputElement>('input[aria-label="Start note"]')!
  await act(async () => input.focus())
  const active = () => el.querySelector('.graph-endpoint [aria-selected=true]')?.textContent
  const before = active()
  expect(before).toBeTruthy()
  for (const key of ['ArrowDown', 'Enter', 'Escape']) {
    const event = new KeyboardEvent('keydown', {
      key,
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      input.dispatchEvent(event)
    })
    expect(active()).toBe(before)
    expect(event.defaultPrevented).toBe(false)
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  }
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

it('only opens verified source locations and drops an obsolete response when closed', async () => {
  const source = {
    noteId: 'a',
    targetId: 'b',
    bookId: 'b1',
    bodyVersion: 4,
    at: 12,
    before: 'Current',
    after: '!',
  }
  let resolve!: (s: typeof source) => void
  const delayed = new Promise<typeof source>((r) => {
    resolve = r
  })
  const linkSource = vi
    .fn<() => Promise<typeof source>>(async () => source)
    .mockImplementationOnce(() => delayed)
  const { host: el, onOpenNote } = mount(
    {
      linkGraph: async () => sampleView,
      semanticStatus: async () => ({ state: 'unavailable' }),
      linkSource,
    },
    { initialFocus: 'b' },
  )
  await act(async () => {
    await Promise.resolve()
  })
  const inspect = el.querySelector<HTMLButtonElement>('.graph-focus-panel .graph-inspect')!
  await act(async () => inspect.click())
  await act(async () => inspect.click())
  await act(async () => inspect.click())
  await act(async () => resolve({ ...source, before: 'Outdated' }))
  expect(el.textContent).not.toContain('Outdated')
  expect(el.querySelector('.graph-source')?.textContent).toContain('Current')
  await act(async () => el.querySelector<HTMLButtonElement>('.graph-source button')!.click())
  expect(onOpenNote).toHaveBeenCalledWith('a', { source })
})

it('ranks a visible title above hidden identifier fragments in path search', async () => {
  const view = {
    ...sampleView,
    notes: [
      { ...sampleView.notes[0]!, id: 'prefix0129', title: 'Birds 1294' },
      { ...sampleView.notes[1]!, id: 'b', title: 'Survey 0129' },
    ],
  }
  const { host: el } = mount({
    linkGraph: async () => view,
    semanticStatus: async () => ({ state: 'unavailable' }),
  })
  await act(async () => {
    await Promise.resolve()
  })
  await act(async () => el.querySelector<HTMLButtonElement>('.graph-path-toggle')!.click())
  const input = el.querySelector<HTMLInputElement>('input[aria-label="Start note"]')!
  act(() => input.focus())
  const enter = (term: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, term)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  enter('0129')
  const active = () => el.querySelector('.graph-endpoint [aria-selected=true]')?.textContent
  expect(active()).toBe('Survey 0129')
  enter('prefix0129')
  expect(active()).toBe('Birds 1294')
})

it('reviews a suggestion in either direction before writing once and offering undo', async () => {
  const draft = {
    sourceId: 'a',
    targetId: 'b',
    source: 'Alpha',
    target: 'Beta',
    version: 2,
    targetVersion: 1,
    tail: 'Habitat',
    addition: '\n\n[Beta](devot://note/b)',
  }
  const reviewGraphLink = vi.fn<(from: string) => Promise<typeof draft | null>>(
    async (from: string) => (from === 'a' ? draft : null),
  )
  const appendGraphLink = vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([1]))
  const undoGraphLink = vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([2]))
  const { host: el } = mount(
    {
      linkGraph: async () => ({
        ...sampleView,
        links: [],
        linkCount: 0,
        edges: sampleView.edges.slice(1),
      }),
      semanticStatus: async () => ({ state: 'ready' }),
      compareGraphNotes: async () => [
        { id: 'b', title: 'Beta', excerpt: 'Trees' },
        { id: 'a', title: 'Alpha', excerpt: 'Habitat' },
      ],
      reviewGraphLink,
      appendGraphLink,
      undoGraphLink,
    },
    { editing: true, initialFocus: 'b', workspaceBookIds: ['b1'] },
  )
  await act(async () => {
    await Promise.resolve()
  })
  const click = async (selector: string) =>
    act(async () => el.querySelector<HTMLButtonElement>(selector)!.click())
  await click('.graph-focus-panel .graph-inspect')
  expect(reviewGraphLink).not.toHaveBeenCalled()
  await click('.graph-source .graph-link-review')
  expect(reviewGraphLink).toHaveBeenCalledWith('b', 'a', ['b1'])
  await click('.graph-link-sheet .graph-link-swap')
  expect(el.querySelector('.graph-link-sheet ins')?.textContent).toContain('[Beta]')
  expect(appendGraphLink).not.toHaveBeenCalled()
  const changed = vi.fn<(event: Event) => void>()
  window.addEventListener(DB_CHANGED, changed)
  try {
    await click('.graph-link-sheet .button-default')
    expect(appendGraphLink).toHaveBeenCalledExactlyOnceWith(draft, ['b1'])
    await click('.graph-link-sheet .graph-link-undo')
    expect(undoGraphLink).toHaveBeenCalledExactlyOnceWith('a', 'b', 2)
    expect(changed.mock.calls.map(([event]) => (event as CustomEvent).detail.notes)).toEqual([
      ['a'],
      ['a'],
    ])
  } finally {
    window.removeEventListener(DB_CHANGED, changed)
  }
})

it('reads a suggested pair on demand without presenting excerpts as a citation', async () => {
  const compareGraphNotes = vi.fn<() => Promise<unknown>>(async () => [
    { id: 'b', title: 'Beta', excerpt: 'Trees' },
    { id: 'a', title: 'Alpha', excerpt: 'Habitat' },
  ])
  const { host: el } = mount(
    {
      linkGraph: async () => ({
        ...sampleView,
        links: [],
        linkCount: 0,
        edges: sampleView.edges.slice(1),
      }),
      semanticStatus: async () => ({ state: 'ready' }),
      compareGraphNotes,
    },
    { initialFocus: 'b', workspaceBookIds: ['b1'] },
  )
  await act(async () => {
    await Promise.resolve()
  })
  expect(compareGraphNotes).not.toHaveBeenCalled()
  await act(async () =>
    el.querySelector<HTMLButtonElement>('.graph-focus-panel .graph-inspect')!.click(),
  )
  expect(compareGraphNotes).toHaveBeenCalledWith('b', 'a', ['b1'])
  expect([...el.querySelectorAll('.graph-source blockquote')].map((e) => e.textContent)).toEqual([
    'Trees',
    'Habitat',
  ])
  const write = vi.spyOn(clipboard, 'writeClipboardText').mockResolvedValue(undefined)
  try {
    await act(async () =>
      el.querySelector<HTMLButtonElement>('.graph-source button:last-child')!.click(),
    )
    expect(write).toHaveBeenCalledWith('- [Beta](devot://note/b)\n- [Alpha](devot://note/a)')
  } finally {
    write.mockRestore()
  }
})

it('can seek through hidden notes while respecting workspace boundaries and discarding late answers', async () => {
  const summaries = new Map(
    [
      ...sampleView.notes,
      { ...sampleView.notes[0]!, id: 'x', title: 'Elsewhere', bookId: 'b2' },
    ].map((n) => [n.id, { ...n, updatedAt: 1, createdAt: 1, bodyVersion: 1, pinned: false }]),
  )
  let finish!: (value: GraphData) => void
  const graphRoute = vi.fn<(...args: unknown[]) => Promise<GraphData>>(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const { host: el } = mount(
    {
      linkGraph: async () => ({
        ...sampleView,
        notes: sampleView.notes.slice(1),
        edges: [],
        links: [],
        linkCount: 0,
      }),
      graphRoute,
      semanticStatus: async () => ({ state: 'unavailable' }),
    },
    { summaries, initialFocus: 'b', workspaceBookIds: ['b1'] },
  )
  await act(async () => {
    await Promise.resolve()
  })
  const section = el.querySelector<HTMLElement>('.graph-path')!
  await act(async () => section.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click())
  const check = section.querySelector<HTMLInputElement>(
    'input[aria-label="Search beyond the canvas"]',
  )!
  await act(async () => check.click())
  const input = section.querySelector<HTMLInputElement>('input[aria-label="End note"]')!
  await act(async () => input.focus())
  expect(section.textContent).not.toContain('Elsewhere')
  expect(section.textContent).toContain('Alpha')
  await act(async () =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  )
  expect(graphRoute).toHaveBeenCalledWith('b', 'a', false, ['b1'])
  await act(async () => check.click())
  await act(async () => finish(sampleView))
  expect(section.querySelector('.graph-path-results ol')).toBeNull()
  await act(async () => check.click())
  await act(async () => finish(sampleView))
  expect(section.querySelectorAll('.graph-path-results ol li')).toHaveLength(2)
})

it('scrubs note dates without reading the graph again or resetting the camera', async () => {
  const summaries = new Map(
    sampleView.notes.map((n, i) => [
      n.id,
      { ...n, createdAt: i * 1000, updatedAt: 2000, pinned: false, bodyVersion: 1 },
    ]),
  )
  const linkGraph = vi.fn<() => Promise<GraphData>>(async () => sampleView)
  const { host: el } = mount(
    { linkGraph, semanticStatus: async () => ({ state: 'off' }) },
    { summaries },
  )
  await act(async () => {
    await Promise.resolve()
  })
  const click = async (s: string) =>
    act(async () => el.querySelector<HTMLButtonElement>(s)!.click())
  const canvas = el.querySelector('canvas')
  expect(el.querySelector('.graph-timeline input')).toBeNull()
  await click('.graph-time-toggle')
  const range = el.querySelector<HTMLInputElement>('.graph-timeline input')!
  expect(range.max).toBe('1')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await click('.graph-time-play')
    expect(range.value).toBe('0')
    expect(el.querySelector('.graph-time-play')?.textContent).toBe('Pause')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(el.querySelector('.graph-time-play')?.textContent).toBe('Play')
  } finally {
    vi.useRealTimers()
  }
  expect(range.getAttribute('aria-valuetext')).toContain('2 notes')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, '0')
    range.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(range.getAttribute('aria-valuetext')).toContain('1 note')
  const select = el.querySelector<HTMLSelectElement>('select.graph-time-mode')!
  act(() => {
    select.value = 'updatedAt'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(range.disabled).toBe(true)
  expect(range.getAttribute('aria-valuetext')).toContain('2 notes')
  await click('.graph-time-toggle')
  expect(el.querySelector('.graph-timeline input')).toBeNull()
  expect(el.querySelector('canvas')).toBe(canvas)
  expect(linkGraph).toHaveBeenCalledOnce()
})

it('previews one missing destination before replacing it and can undo after a graph refresh', async () => {
  const missing: GraphData = {
    ...sampleView,
    notes: [
      { ...sampleView.notes[0]!, title: '' },
      { ...sampleView.notes[1]!, title: '' },
      { ...sampleView.notes[1]!, id: 'unresolved:gone', kind: 'unresolved', title: 'gone' },
    ],
    edges: [{ source: 0, target: 2, kind: 'link', bidirectional: false }],
    links: [],
  }
  const source = {
    noteId: 'a',
    targetId: 'gone',
    bookId: 'b1',
    bodyVersion: 4,
    at: 23,
    before: 'See ',
    label: 'forest',
    after: ' now',
  }
  const missingLinkSource = vi.fn<() => Promise<typeof source>>(async () => source)
  const repairGraphLink = vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([1]))
  const undoGraphRepair = vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([2]))
  const { host: el } = mount(
    {
      linkGraph: async () => (repairGraphLink.mock.calls.length ? sampleView : missing),
      semanticStatus: async () => ({ state: 'ready' }),
      headlines: async () => ({ a: 'Source headline', b: 'A familiar trail' }),
      missingLinkSource,
      repairGraphLink,
      undoGraphRepair,
    },
    { editing: true, workspaceBookIds: ['b1'] },
  )
  await act(async () => {
    await Promise.resolve()
  })
  const click = async (selector: string) =>
    act(async () => el.querySelector<HTMLButtonElement>(selector)!.click())
  await click('.graph-review-missing')
  expect(missingLinkSource).toHaveBeenCalledWith('a', 'gone', ['b1'])
  expect(el.querySelector('.graph-repair mark')?.textContent).toBe('forest')
  const target = el.querySelector<HTMLInputElement>('.graph-replacement input')!
  act(() => target.focus())
  await click('.graph-replacement [role=option]')
  expect(el.querySelector('.graph-repair')?.textContent).toContain('A familiar trail')
  expect(repairGraphLink).not.toHaveBeenCalled()
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, value)
      target.dispatchEvent(new Event('input', { bubbles: true }))
    })
  type('unknown trail')
  expect(el.querySelector<HTMLButtonElement>('.graph-repair .button-default')!.disabled).toBe(true)
  type('familiar')
  await click('.graph-replacement [role=option]')
  await click('.graph-repair .button-default')
  expect(repairGraphLink).toHaveBeenCalledExactlyOnceWith(source, 'b', ['b1'])
  await click('.graph-repair .graph-link-undo')
  expect(undoGraphRepair).toHaveBeenCalledExactlyOnceWith(source, 'b')
})
