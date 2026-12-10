// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphView as GraphData } from '../../../core/graph'
import type { Core } from '../core-client'
import { LocalGraphPanel } from './LocalGraphPanel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const localView: GraphData = {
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
      bookId: null,
      status: 'none',
      tagIds: [],
      color: 'focus',
    },
    {
      id: 'b',
      title: 'Beta',
      kind: 'note',
      x: 40,
      y: 0,
      links: 1,
      inLinks: 1,
      outLinks: 0,
      isOrphan: false,
      bookId: null,
      status: 'none',
      tagIds: [],
      color: 'default',
    },
  ],
  links: [[0, 1]],
  edges: [{ source: 0, target: 1, kind: 'link', bidirectional: false }],
  linkCount: 1,
  semanticCount: 0,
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

describe('LocalGraphPanel', () => {
  it('fetches the focused note neighborhood and lists direct connections', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(() =>
      Promise.resolve(localView),
    )
    const semanticStatus = vi.fn<() => Promise<{ state: 'ready'; notes: number }>>(() =>
      Promise.resolve({ state: 'ready', notes: 2 }),
    )
    const onOpenNote = vi.fn<(id: string, options?: { newWindow?: boolean }) => void>()
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <LocalGraphPanel
          core={{ linkGraph, semanticStatus } as unknown as Core}
          noteId="a"
          shown={true}
          onOpenNote={onOpenNote}
        />,
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(linkGraph).toHaveBeenCalledWith(expect.objectContaining({ focus: 'a', depth: 2 }))
    const item = host.querySelector('.local-graph-item') as HTMLButtonElement | null
    expect(item?.textContent).toContain('Beta')
    await act(async () => {
      item!.click()
    })
    expect(onOpenNote).toHaveBeenCalledWith('b', { newWindow: false })
  })

  it('does not query the core while hidden', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(() =>
      Promise.resolve(localView),
    )
    const semanticStatus = vi.fn<() => Promise<{ state: 'ready'; notes: number }>>(() =>
      Promise.resolve({ state: 'ready', notes: 2 }),
    )
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <LocalGraphPanel
          core={{ linkGraph, semanticStatus } as unknown as Core}
          noteId="a"
          shown={false}
          onOpenNote={() => {}}
        />,
      )
      await Promise.resolve()
    })
    expect(linkGraph).not.toHaveBeenCalled()
  })
})
