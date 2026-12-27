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
    const counts = { curves: 0, strokes: 0, arrows: 0 }
    const noop = () => {}
    const context = new Proxy(
      {
        globalAlpha: 1,
        measureText: () => ({ width: 34 }),
        stroke: () => counts.strokes++,
        quadraticCurveTo: () => counts.curves++,
        lineTo: () => counts.arrows++,
      },
      {
        get(target, key) {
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
        event('pointermove', 20)
        event('pointermove', 40)
      })
      expect(frames.size).toBe(1)
      tick()
      expect(frames.size).toBe(motion === 'full' ? 1 : 0)
      expect(counts.curves).toBeGreaterThanOrEqual(dense.edges.length)
      expect(counts.strokes).toBeLessThan(900)
      await act(async () => {
        event('pointerup', 40)
      })
      for (let i = 0; i < 120 && frames.size; i++) tick()
      expect(frames.size).toBe(0)
      expect(counts.strokes).toBeGreaterThanOrEqual(dense.edges.length)
      expect(counts.arrows).toBeGreaterThanOrEqual(dense.edges.length * 2)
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
    viewport.width += 100
    viewport.height += 50
    onSize()
    expect(camera().zoom).toBe(manual.zoom)
    expect(camera().x).toBeCloseTo(manual.x + 50)
    expect(camera().y).toBeCloseTo(manual.y + 25)
    handle.current!.fit()
    verify()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    width.mockRestore()
    height.mockRestore()
    get.mockRestore()
    vi.unstubAllGlobals()
  }
})
