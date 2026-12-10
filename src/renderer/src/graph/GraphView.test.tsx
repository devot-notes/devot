// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphView as GraphData } from '../../../core/graph'
import type { Core } from '../core-client'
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
    const btn = [...el.querySelectorAll('ul.visually-hidden button')].find(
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
    })
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    warn.mockRestore()
  })
})
