// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphView as GraphData } from '../../../core/graph'
import type { Core } from '../core-client'
import { DEFAULT_LOCAL_SETTINGS, saveLocalGraphSettings } from './settings'
import { DB_CHANGED } from '../externalChanges'
import { LocalGraphPanel } from './LocalGraphPanel'
import { watchCompositions } from '../ime'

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

async function mountLocal(view: GraphData) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const linkGraph = vi.fn<(...args: unknown[]) => Promise<GraphData>>(async () => view)
  const onOpenNote = vi.fn<(id: string, options?: { newWindow?: boolean }) => void>()
  const core = { linkGraph, semanticStatus: async () => ({ state: 'ready' }) } as unknown as Core
  await act(async () => {
    root!.render(<LocalGraphPanel core={core} noteId="a" shown onOpenNote={onOpenNote} />)
  })
  return { el: host, linkGraph, onOpenNote }
}

function setValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

it('reuses a settled snapshot for tags, toggles arrows locally and refreshes after writes', async () => {
  const { el, linkGraph } = await mountLocal(localView)
  const toggle = (name: string) =>
    [...el.querySelectorAll('label')].find((l) => l.textContent === name)!.querySelector('input')!
  expect(linkGraph).toHaveBeenCalledTimes(1)
  await act(async () => toggle('Tag nodes').click())
  expect(linkGraph).toHaveBeenLastCalledWith(
    expect.objectContaining({ showTags: true, reuseSnapshot: true }),
  )
  await act(async () => toggle('Directional arrows').click())
  expect(linkGraph).toHaveBeenCalledTimes(2)
  await act(async () => {
    window.dispatchEvent(new CustomEvent(DB_CHANGED))
  })
  expect(linkGraph).toHaveBeenLastCalledWith(expect.objectContaining({ reuseSnapshot: false }))
})

it('offers a depth reduction on truncated results and coalesces slider input', async () => {
  const { el, linkGraph } = await mountLocal({
    ...localView,
    capped: true,
    edges: [],
    links: [],
    linkCount: 0,
  })
  expect(el.textContent).toContain('Partial graph')
  expect(el.textContent).not.toContain('No notes link')
  const slider = el.querySelector<HTMLInputElement>('input[type=range]')!
  vi.useFakeTimers()
  try {
    await act(async () => {
      for (const value of ['3', '4', '5']) setValue(slider, value)
    })
    expect(linkGraph).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180)
    })
    expect(linkGraph).toHaveBeenCalledTimes(2)
    expect(linkGraph).toHaveBeenLastCalledWith(
      expect.objectContaining({ depth: 5, reuseSnapshot: false }),
    )
    await act(async () =>
      el.querySelector<HTMLButtonElement>('.local-graph-partial button')!.click(),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180)
    })
    expect(linkGraph).toHaveBeenLastCalledWith(expect.objectContaining({ depth: 1 }))
    expect(el.querySelector('.local-graph-partial button')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

function mountSearchableConnections() {
  const rows = Array.from({ length: 120 }, (_, i) => ({
    ...localView.notes[1]!,
    id: 'id' + i,
    title: 'Result ' + i,
  }))
  return mountLocal({
    ...localView,
    notes: [localView.notes[0]!, ...rows],
    edges: rows.map((_, i) => ({ ...localView.edges[0]!, target: i + 1 })),
    links: rows.map((_, i) => [0, i + 1]),
    linkCount: rows.length,
  })
}

it('does not open a connected note or clear the filter when confirming or cancelling a composition', async () => {
  const { el, onOpenNote } = await mountSearchableConnections()
  const input = el.querySelector<HTMLInputElement>('input[type=search]')!
  await act(async () => setValue(input, 'Result 119'))
  const stop = watchCompositions(window, () => 0)
  try {
    for (const key of ['Enter', 'Escape']) {
      for (const fields of [
        { isComposing: true },
        { keyCode: 229 },
        { keyCode: key === 'Enter' ? 13 : 27 },
      ]) {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...fields,
        })
        await act(async () => {
          if (event.keyCode === 13 || event.keyCode === 27)
            input.dispatchEvent(new Event('compositionend', { bubbles: true }))
          input.dispatchEvent(event)
        })
        expect(onOpenNote).not.toHaveBeenCalled()
        expect(input.value).toBe('Result 119')
        expect(event.defaultPrevented).toBe(false)
      }
    }
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onOpenNote).toHaveBeenCalledExactlyOnceWith('id119', { newWindow: false })
  } finally {
    stop()
  }
})

it('limits the first list paint and searches all direct links without reading storage again', async () => {
  const { el, linkGraph, onOpenNote } = await mountSearchableConnections()
  const buttons = () => el.querySelectorAll<HTMLButtonElement>('.local-graph-item')
  const first = buttons().length
  expect(first).toBeGreaterThan(0)
  expect(first).toBeLessThan(120)
  await act(async () => el.querySelector<HTMLButtonElement>('.local-graph-more')!.click())
  expect(buttons().length).toBeGreaterThan(first)
  const search = el.querySelector<HTMLInputElement>('input[type=search]')!
  await act(async () => setValue(search, 'RESULT 119'))
  expect(buttons()).toHaveLength(1)
  await act(async () => {
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, shiftKey: true }),
    )
  })
  expect(onOpenNote).toHaveBeenCalledWith('id119', { newWindow: true })
  await act(async () => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(search.value).toBe('')
  expect(buttons()).toHaveLength(first)
  expect(linkGraph).toHaveBeenCalledTimes(1)
})

it('retries a failed neighborhood read without leaving the inspector', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const { el, linkGraph } = await mountLocal(localView)
    linkGraph.mockRejectedValueOnce(new Error('E_TEST'))
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_CHANGED))
    })
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    await act(async () => el.querySelector<HTMLButtonElement>('[role="alert"] button')!.click())
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(linkGraph).toHaveBeenLastCalledWith(expect.objectContaining({ reuseSnapshot: false }))
    expect(el.querySelector('.local-graph-item')?.textContent).toContain('Beta')
  } finally {
    warn.mockRestore()
  }
})

it('releases hidden neighborhoods and never shows old data before the new read finishes', async () => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const releaseGraphSnapshot = vi.fn<(owner: number) => Promise<void>>(async () => {})
  const linkGraph = vi.fn<(request: { snapshotOwner: number }) => Promise<GraphData>>(
    async () => localView,
  )
  const core = {
    releaseGraphSnapshot,
    linkGraph,
    semanticStatus: async () => ({ state: 'unavailable' }),
  } as unknown as Core
  const show = async (shown: boolean) =>
    act(async () => {
      root!.render(<LocalGraphPanel core={core} noteId="a" shown={shown} onOpenNote={() => {}} />)
    })
  await show(true)
  const first = linkGraph.mock.calls[0]![0].snapshotOwner
  expect(first).toBeGreaterThan(0)
  expect(host.querySelector('.local-graph-item')?.textContent).toContain('Beta')
  await show(false)
  expect(releaseGraphSnapshot).toHaveBeenCalledExactlyOnceWith(first)
  let done!: (value: GraphData) => void
  linkGraph.mockImplementationOnce(
    () =>
      new Promise<GraphData>((resolve) => {
        done = resolve
      }),
  )
  await show(true)
  expect(linkGraph.mock.calls.at(-1)![0].snapshotOwner).not.toBe(first)
  expect(host.querySelector('.local-graph-item')).toBeNull()
  await act(async () => done(localView))
  expect(host.querySelector('.local-graph-item')?.textContent).toContain('Beta')
})

it('supersedes pending neighborhood refreshes when changing the visible layers', async () => {
  const { el, linkGraph } = await mountLocal(localView)
  let done!: (view: GraphData) => void
  const blocked = new Promise<GraphData>((resolve) => {
    done = resolve
  })
  linkGraph.mockReturnValueOnce(blocked)
  await act(async () => {
    for (let i = 0; i < 30; i++) window.dispatchEvent(new CustomEvent(DB_CHANGED))
  })
  expect(linkGraph).toHaveBeenCalledTimes(2)
  const toggle = [...el.querySelectorAll('label')]
    .find((label) => label.textContent === 'Tag nodes')!
    .querySelector('input')!
  await act(async () => toggle.click())
  expect(linkGraph).toHaveBeenLastCalledWith(
    expect.objectContaining({ showTags: true, reuseSnapshot: false }),
  )
  await act(async () => done({ ...localView, notes: [], edges: [], links: [] }))
  expect(linkGraph).toHaveBeenCalledTimes(3)
  expect(el.querySelector('.local-graph-item')?.textContent).toContain('Beta')
})

it('starts a structural neighborhood without blocking on disabled semantic indexing', async () => {
  saveLocalGraphSettings({ ...DEFAULT_LOCAL_SETTINGS, showSemantic: false })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const linkGraph = vi.fn<() => Promise<GraphData>>(async () => localView)
  let ready!: (value: { state: 'ready' }) => void
  const status = new Promise<{ state: 'ready' }>((resolve) => {
    ready = resolve
  })
  const core = { linkGraph, semanticStatus: () => status } as unknown as Core
  await act(async () => {
    root!.render(<LocalGraphPanel core={core} noteId="a" shown onOpenNote={() => {}} />)
  })
  expect(linkGraph).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ focus: 'a', showSemantic: false }),
  )
  await act(async () => ready({ state: 'ready' }))
  expect(linkGraph).toHaveBeenCalledTimes(1)
})
