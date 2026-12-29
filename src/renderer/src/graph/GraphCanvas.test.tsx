// @vitest-environment happy-dom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { linkGraphView, type GraphView } from '../../../core/graph'
import { GraphCanvas, type GraphCanvasHandle } from './GraphCanvas'
import { fitCamera, toScreen } from './view'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const dense: GraphView = {
  notes: Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    title: 'Node ' + i,
    kind: 'note',
    x: (i % 10) * 10,
    y: Math.floor(i / 10) * 10,
    links: 44,
    inLinks: 22,
    outLinks: 22,
    isOrphan: false,
    bookId: null,
    status: 'none',
    tagIds: [],
    color: 'default',
  })),
  links: [],
  edges: Array.from({ length: 2200 }, (_, i) => ({
    source: i % 100,
    target: (i + 1 + Math.floor(i / 100)) % 100,
    kind: 'link',
    bidirectional: false,
  })),
  linkCount: 2200,
  semanticCount: 0,
  capped: false,
}

it('cancels a pending note click on window blur and accepts a new pointer', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const opened = vi.fn<(id: string) => void>()
  const view = { ...dense, notes: dense.notes.slice(0, 1), edges: [], linkCount: 0 }
  try {
    await act(async () => {
      root.render(
        <GraphCanvas view={view} fitInsets={0} showArrows ariaLabel="Graph" onOpenNote={opened} />,
      )
    })
    const canvas = host.querySelector('canvas')!
    canvas.setPointerCapture = () => {}
    canvas.hasPointerCapture = (id) => id === 1
    canvas.releasePointerCapture = vi.fn<(id: number) => void>()
    const send = (type: string, pointerId: number) =>
      canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, button: 0 }))
    await act(async () => {
      send('pointerdown', 1)
      window.dispatchEvent(new FocusEvent('blur'))
      send('pointerup', 1)
    })
    expect(opened).not.toHaveBeenCalled()
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1)
    await act(async () => {
      send('pointerdown', 2)
      // A delayed capture-loss event from the cancelled press must leave the new one alone.
      send('lostpointercapture', 1)
      send('pointerup', 2)
    })
    expect(opened.mock.calls.map(([id]) => id)).toEqual(['0'])
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it.each(['full', 'reduced'])(
  'schedules one drag paint per frame and restores detail in %s motion',
  async (motion) => {
    const before = document.documentElement.dataset['motion']
    document.documentElement.dataset['motion'] = motion
    const frames = new Map<number, FrameRequestCallback>()
    let next = 1
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frames.set(next, fn)
      return next++
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id)
    })
    const counts = {
      curves: 0,
      strokes: 0,
      arrows: 0,
      saves: 0,
      restores: 0,
      fonts: 0,
      fontReads: 0,
      dash: 0,
    }
    let dash: number[] = []
    let trace: number[][] | undefined
    const noop = () => {}
    const context = new Proxy(
      {
        globalAlpha: 1,
        measureText: () => ({ width: 34 }),
        stroke: () => counts.strokes++,
        save: () => counts.saves++,
        restore: () => counts.restores++,
        setLineDash: (pattern: number[]) => {
          counts.dash++
          dash = pattern
        },
        quadraticCurveTo: () => {
          counts.curves++
          trace?.push(dash)
        },
        lineTo: () => counts.arrows++,
      },
      {
        set(target, key, value) {
          if (key === 'font') counts.fonts++
          return Reflect.set(target, key, value)
        },
        get(target, key) {
          if (key === 'font') counts.fontReads++
          return Reflect.get(target, key) ?? noop
        },
      },
    ) as unknown as CanvasRenderingContext2D
    const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const tick = () => {
      const current = [...frames.values()]
      frames.clear()
      counts.curves = counts.strokes = counts.arrows = 0
      for (const fn of current) fn(0)
    }
    try {
      await act(async () =>
        root.render(
          <GraphCanvas
            view={dense}
            showArrows
            fitInsets={0}
            ariaLabel="Graph"
            onOpenNote={() => {}}
          />,
        ),
      )
      const canvas = host.querySelector('canvas')!
      canvas.setPointerCapture = noop
      tick()
      expect(counts.curves).toBeGreaterThanOrEqual(dense.edges.length)
      // One homogeneous run still strokes every edge at rest. It should
      // not save/restore context state or reset a dash pattern per edge.
      expect(counts.strokes).toBeGreaterThanOrEqual(dense.edges.length)
      expect(counts.saves).toBeLessThan(2 * dense.notes.length + 4)
      expect(counts.saves).toBe(counts.restores)
      expect(counts.dash).toBeLessThanOrEqual(1)
      expect(counts.fonts).toBeLessThanOrEqual(3)
      expect(counts.fontReads).toBe(0)
      const start = toScreen(fitCamera(dense.notes, 800, 600, 0), dense.notes[0]!)
      const event = (type: string, dx = 0) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientX: start.x + dx,
            clientY: start.y,
          }),
        )
      await act(async () => {
        event('pointerdown')
        event('pointermove', -20)
        event('pointermove', -40)
      })
      expect(frames.size).toBe(1)
      tick()
      expect(frames.size).toBe(motion === 'full' ? 1 : 0)
      expect(counts.curves).toBeGreaterThanOrEqual(dense.edges.length)
      expect(counts.strokes).toBeLessThan(900)
      await act(async () => {
        event('pointerup', -40)
      })
      // A refresh returns fresh IDs and coordinates from the worker,
      // while a manual drag exists only on this canvas.
      const opened = vi.fn<(id: string) => void>()
      const refresh = async (view: GraphView) => {
        await act(async () =>
          root.render(
            <GraphCanvas
              view={view}
              showArrows
              fitInsets={0}
              ariaLabel="Graph"
              onOpenNote={opened}
            />,
          ),
        )
      }
      const click = async (dx: number) => {
        await act(async () => {
          event('pointerdown', dx)
          event('pointerup', dx)
        })
      }
      const renamed = structuredClone(dense)
      renamed.notes[0]!.title = 'Renamed'
      await refresh(renamed)
      await click(-40)
      expect(opened.mock.calls[0]?.[0]).toBe('0')
      for (let i = 0; i < 120 && frames.size; i++) tick()
      expect(frames.size).toBe(0)
      expect(counts.strokes).toBeGreaterThanOrEqual(dense.edges.length)
      expect(counts.arrows).toBeGreaterThanOrEqual(dense.edges.length * 2)
      const replaced = structuredClone(renamed)
      replaced.notes[0]!.id = 'replacement'
      await refresh(replaced)
      await click(-40)
      expect(opened).toHaveBeenCalledTimes(1)
      await click(0)
      expect(opened.mock.calls[1]?.[0]).toBe('replacement')
      // A new mixed layer must reset both dashed styles before solid links,
      // preserving both arrowheads of a reciprocal link.
      const mixed: GraphView = {
        ...dense,
        edges: [
          { source: 0, target: 1, kind: 'semantic', bidirectional: true },
          { source: 1, target: 2, kind: 'tag', bidirectional: false },
          { source: 2, target: 3, kind: 'link', bidirectional: true },
          { source: 3, target: 4, kind: 'link', bidirectional: false },
          { source: 4, target: 5, kind: 'semantic', bidirectional: true },
          { source: 5, target: 6, kind: 'link', bidirectional: false },
        ],
      }
      await act(async () =>
        root.render(
          <GraphCanvas view={mixed} showArrows fitInsets={0} ariaLabel="Graph" onOpenNote={noop} />,
        ),
      )
      trace = []
      tick()
      expect(trace).toEqual([[2.5, 4], [2, 3], [], [], [2.5, 4], []])
      expect(counts.arrows).toBe(8)
    } finally {
      await act(async () => root.unmount())
      host.remove()
      width.mockRestore()
      height.mockRestore()
      get.mockRestore()
      vi.unstubAllGlobals()
      if (before === undefined) delete document.documentElement.dataset['motion']
      else document.documentElement.dataset['motion'] = before
    }
  },
)

it('fits a large connected component and a lone note across viewport changes', async () => {
  const n = 360
  const view = linkGraphView(
    {
      notes: Array.from({ length: n + 1 }, (_, i) => ({
        id: String(i),
        title: i === n ? '' : 'Field note ' + i,
      })),
      links: Array.from({ length: n }, (_, i) =>
        [1, 7, 63, 137].map((step) => [String(i), String((i + step) % n)] as [string, string]),
      ).flat(),
    },
    { showOrphans: true, forces: { distance: 64 } },
  )
  expect(view.notes.length).toBe(361)
  expect(view.edges.length).toBe(1440)
  const viewport = { width: 1332, height: 922 }
  const insets = { top: 64, right: 260, left: 32, bottom: 56 }
  let onSize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        onSize = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('devicePixelRatio', 2)
  let frame: FrameRequestCallback = () => {}
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frame = fn
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const dots = new Map<string, { x: number; y: number; radius: number }>()
  const labels: { x: number; y: number }[] = []
  let edgeOpacity = 1
  const pixels = new Set<string>()
  const noop = () => {}
  let curves = 0
  const context = new Proxy(
    {
      measureText: () => ({ width: 100 }),
      quadraticCurveTo: () => {
        curves++
        edgeOpacity = context.globalAlpha
      },
      globalAlpha: 1,
      fillText: (_text: string, x: number, y: number) => labels.push({ x, y }),
      arc: (x: number, y: number, radius: number) => {
        if (
          x < insets.left - 1 ||
          x > viewport.width - insets.right + 1 ||
          y < insets.top - 1 ||
          y > viewport.height - insets.bottom + 1
        )
          return
        dots.set(x + ',' + y, { x, y, radius })
        pixels.add(Math.floor(x / 10) + ',' + Math.floor(y / 10))
      },
    },
    {
      get(target, key) {
        return Reflect.get(target, key) ?? noop
      },
    },
  ) as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  const width = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(() => viewport.width)
  const height = vi
    .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
    .mockImplementation(() => viewport.height)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const handle = createRef<GraphCanvasHandle>()
  const camera = () => handle.current!.capture('0')!.camera
  const verify = () => {
    dots.clear()
    labels.length = 0
    pixels.clear()
    curves = 0
    frame(0)
    expect(dots.size).toBe(361)
    expect(curves).toBe(1440)
    expect(pixels.size).toBeGreaterThan(230)
    // Overview labels can flip above or hide, but should never paint over
    // other note centers. Hover and keyboard labels have their own priority.
    expect(labels.length).toBeGreaterThan(1)
    const covered = [...dots.values()].filter(({ x, y }) =>
      labels.some((text) => Math.abs(text.x - x) < 50 && y >= text.y && y <= text.y + 13),
    )
    expect(covered.length).toBe(0)
  }
  try {
    await act(async () =>
      root.render(
        <GraphCanvas
          ref={handle}
          view={view}
          showArrows
          fitInsets={insets}
          ariaLabel="Graph"
          onOpenNote={noop}
        />,
      ),
    )
    const initial = camera().zoom
    verify()
    viewport.width = 774
    viewport.height = 461
    onSize()
    expect(camera().zoom).toBeLessThan(initial)
    verify()
    expect(edgeOpacity).toBeLessThan(0.65)
    expect(edgeOpacity).toBeGreaterThan(0)
    expect(Math.max(...[...dots.values()].map((dot) => dot.radius))).toBeLessThan(5)
    handle.current!.zoomBy(1.5)
    const manual = camera()
    onSize()
    expect(camera()).toEqual(manual)
    const chain = { ...view, notes: view.notes.slice(0, 2), edges: [], links: [], linkCount: 0 }
    const show = async (route: boolean) =>
      act(async () =>
        root.render(
          <GraphCanvas
            ref={handle}
            view={route ? chain : view}
            isolated={route}
            showArrows
            fitInsets={insets}
            ariaLabel="Graph"
            onOpenNote={noop}
          />,
        ),
      )
    await show(true)
    expect(camera().zoom).not.toBe(manual.zoom)
    await show(false)
    expect(camera()).toEqual(manual)
    viewport.width += 100
    viewport.height += 50
    onSize()
    expect(camera().zoom).toBe(manual.zoom)
    expect(camera().x).toBeCloseTo(manual.x + 50)
    expect(camera().y).toBeCloseTo(manual.y + 25)
    handle.current!.fit()
    verify()
    const edge = view.edges[0]!
    const path = { nodes: new Set([edge.source, edge.target]), edges: new Set([edge]) }
    await act(async () =>
      root.render(
        <GraphCanvas
          ref={handle}
          view={view}
          path={path}
          showArrows
          fitInsets={insets}
          ariaLabel="Graph"
          onOpenNote={noop}
        />,
      ),
    )
    labels.length = 0
    frame(0)
    // No unrelated labels floating over the route, and a background dot
    // cannot hide either of the two note names.
    expect(labels).toHaveLength(2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    width.mockRestore()
    height.mockRestore()
    get.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('reuses accessible rows and the neutral edge layer while moving keyboard focus', async () => {
  let reads = 0
  const view: GraphView = {
    ...dense,
    notes: dense.notes.map((note) => ({
      ...note,
      get title() {
        reads++
        return note.title
      },
    })),
  }
  let curves = 0
  let frame: FrameRequestCallback = () => {}
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frame = fn
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const noop = () => {}
  const context = new Proxy(
    {
      globalAlpha: 1,
      measureText: () => ({ width: 34 }),
      quadraticCurveTo: () => curves++,
    },
    { get: (target, key) => Reflect.get(target, key) ?? noop },
  ) as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const initial = vi.fn<() => void>()
  const next = vi.fn<() => void>()
  const render = async (onOpenNote: () => void, showArrows = true, snapshot = view) =>
    act(async () =>
      root.render(
        <GraphCanvas
          view={snapshot}
          showArrows={showArrows}
          fitInsets={0}
          ariaLabel="Graph"
          onOpenNote={onOpenNote}
        />,
      ),
    )
  const key = async (value: string, extra: KeyboardEventInit = {}) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: value, ...extra }),
      )
    })
  const tick = () => {
    curves = 0
    frame(0)
  }
  try {
    await render(initial)
    tick()
    expect(curves).toBeGreaterThanOrEqual(dense.edges.length)
    const buttons = host.querySelectorAll<HTMLButtonElement>('ul.graph-a11y-list button')
    expect(buttons.length).toBe(view.notes.length)
    reads = 0
    // Identical data with a new outer snapshot still invalidates any
    // open citation, while the canvas can keep its buffers and buttons.
    for (let i = 0; i < 8; i++) await render(next, true, { ...view })
    expect(reads).toBe(0)
    await act(async () => buttons[0]!.focus())
    await render(next, true, { ...view })
    expect(document.activeElement).toBe(buttons[0])
    await key('ArrowDown')
    expect(document.activeElement).toBe(buttons[1])
    expect(reads).toBe(0)
    tick()
    expect(curves).toBe(44)
    reads = 0
    await render(next, true, { ...view, edges: [], linkCount: 0 })
    expect(reads).toBe(0)
    expect(document.activeElement).toBe(buttons[1])
    tick()
    expect(curves).toBe(0)
    reads = 0
    await key('End')
    await key('ArrowDown')
    expect(document.activeElement).toBe(buttons[0])
    await key('ArrowUp')
    expect(document.activeElement).toBe(buttons[99])
    expect(reads).toBe(0)
    expect(host.querySelectorAll('ul li[data-active]')).toHaveLength(1)
    expect(host.querySelectorAll('ul button[tabindex="0"]')).toHaveLength(1)
    expect(host.querySelector('ul button[tabindex="0"]')).toBe(buttons[99])
    await key('Enter', { metaKey: true })
    expect(next).toHaveBeenLastCalledWith('99', { focusOnly: true })
    await key('Home')
    await act(async () => {
      buttons[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    })
    expect(next).toHaveBeenLastCalledWith('0', { newWindow: true })
    expect(initial).not.toHaveBeenCalled()
    await render(next, false)
    expect(reads).toBe(0)
    tick()
    expect(curves).toBeGreaterThanOrEqual(dense.edges.length)
    await act(async () => host.querySelector('canvas')!.focus())
    expect(host.querySelector('ul')!.hasAttribute('data-focused')).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    get.mockRestore()
    width.mockRestore()
    height.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('draws exact dense arrows once at rest after a continuous wheel zoom', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let frame: FrameRequestCallback | undefined
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frame = fn
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = undefined
  })
  let curves = 0
  let blits = 0
  let arrows = 0
  const noop = () => {}
  const context = new Proxy(
    {
      globalAlpha: 1,
      measureText: () => ({ width: 34 }),
      drawImage: () => blits++,
      quadraticCurveTo: () => curves++,
      lineTo: () => arrows++,
    },
    { get: (target, key) => Reflect.get(target, key) ?? noop },
  ) as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const tick = () => {
    const draw = frame
    frame = undefined
    draw?.(0)
  }
  try {
    await act(async () =>
      root.render(
        <GraphCanvas view={dense} showArrows fitInsets={0} ariaLabel="Graph" onOpenNote={noop} />,
      ),
    )
    const canvas = host.querySelector('canvas')!
    tick()
    expect(curves).toBe(dense.edges.length)
    // The test environment's WheelEvent constructor only initializes deltas.
    const zoom = (deltaY: number) =>
      canvas.dispatchEvent(
        Object.assign(new WheelEvent('wheel', { cancelable: true, deltaY }), {
          ctrlKey: true,
          clientX: 400,
          clientY: 300,
        }),
      )
    blits = curves = arrows = 0
    for (let i = 0; i < 12; i++) {
      zoom(-1)
      tick()
      vi.advanceTimersByTime(12)
    }
    expect(blits).toBe(12)
    expect(curves).toBe(0)
    expect(frame).toBeUndefined()
    vi.advanceTimersByTime(250)
    tick()
    expect(curves).toBe(dense.edges.length)
    expect(arrows).toBeGreaterThanOrEqual(dense.edges.length * 2)
    // A very large zoom falls back to complete batched geometry, then restores detail.
    curves = arrows = 0
    zoom(150)
    tick()
    expect(curves).toBe(dense.edges.length)
    expect(arrows).toBe(0)
    vi.advanceTimersByTime(250)
    tick()
    expect(arrows).toBeGreaterThanOrEqual(dense.edges.length * 2)
    zoom(1)
    tick()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    get.mockRestore()
    width.mockRestore()
    height.mockRestore()
    vi.advanceTimersByTime(250)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
  expect(frame).toBeUndefined()
})
