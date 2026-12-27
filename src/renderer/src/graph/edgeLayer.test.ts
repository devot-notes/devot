// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { EdgeLayer, EdgeScene } from './edgeLayer'

it('reuses a dense pan only within the pad and invalidates for zoom, motion, paint and size', () => {
  const layer = new EdgeLayer()
  const g = { drawImage: vi.fn<() => void>() } as unknown as CanvasRenderingContext2D
  const bg = {
    setTransform: vi.fn<() => void>(),
    clearRect() {},
  } as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(bg)
  const paint = vi.fn<() => void>()
  const frame = {
    ratio: 2,
    width: 900,
    height: 600,
    camera: { x: 0, y: 0, zoom: 1 },
    xs: Float64Array.of(1, 2),
    ys: Float64Array.of(3, 4),
    ink: {},
    showArrows: true,
  }
  const draw = () => layer.draw(g, frame, paint)
  try {
    draw()
    frame.camera.x += 50
    draw()
    expect(paint).toHaveBeenCalledTimes(1)
    frame.camera.x += 130
    draw()
    frame.camera.zoom = 2
    draw()
    frame.xs[0] = 30
    draw()
    frame.showArrows = false
    draw()
    frame.ink = {}
    draw()
    frame.width += 100
    draw()
    expect(paint).toHaveBeenCalledTimes(7)
    expect(g.drawImage).toHaveBeenCalledTimes(8)
    frame.width = 1300
    frame.height = 950
    draw()
    frame.camera.x += 10
    draw()
    expect(paint).toHaveBeenCalledTimes(8)
    expect(g.drawImage).toHaveBeenCalledTimes(10)
    const path = {}
    layer.draw(g, { ...frame, path }, paint)
    layer.draw(g, { ...frame, path }, paint)
    layer.draw(g, { ...frame, path: {} }, paint)
    expect(paint).toHaveBeenCalledTimes(10)
    frame.width = 5000
    draw()
    expect(paint).toHaveBeenLastCalledWith(g, 40)
    expect(g.drawImage).toHaveBeenCalledTimes(13)
  } finally {
    get.mockRestore()
  }
})

it('reuses the edge image across a dense hover sweep and repaints only incident links', () => {
  const edges = Array.from({ length: 15_000 }, (_, i) => ({
    source: i % 1500,
    target: (i + 1 + Math.floor(i / 1500)) % 1500,
    kind: 'link' as const,
    bidirectional: false,
  }))
  const scene = new EdgeScene(edges)
  const hover = scene.near(0, -1)
  expect(hover?.size).toBe(21)
  expect(scene.near(0, 8)).toBe(hover)
  expect(scene.near(-1, 0)?.size).toBe(41)
  expect(scene.near(-1, -1)).toBeUndefined()
  const alphas: number[] = []
  const context = {
    globalAlpha: 1,
    drawImage() {
      alphas.push(context.globalAlpha)
    },
  }
  const g = context as unknown as CanvasRenderingContext2D
  const bg = { setTransform() {}, clearRect() {} } as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(bg)
  const frame = {
    ratio: 2,
    width: 900,
    height: 600,
    camera: { x: 0, y: 0, zoom: 1 },
    xs: new Float64Array(1500),
    ys: new Float64Array(1500),
    ink: {},
    showArrows: true,
    focus: -1,
  }
  const passes: [number, string][] = []
  const draw = (center: number, moving = false) =>
    scene.draw(g, frame, center, moving, (_ctx, _margin, lines, pass) => {
      passes.push([lines.length, pass])
    })
  try {
    draw(-1)
    for (let i = 0; i < 100; i++) {
      frame.camera.x += 1
      expect(scene.incident(i)).toHaveLength(20)
      draw(i)
    }
    draw(-1)
    expect(passes.filter(([, pass]) => pass === 'normal')).toEqual([[15000, 'normal']])
    expect(passes.slice(1)).toEqual(Array.from({ length: 100 }, () => [20, 'highlight']))
    expect(alphas[0]).toBe(1)
    expect(alphas[1]).toBeCloseTo(0.16)
    expect(alphas.at(-1)).toBe(1)
    // New fixed focus changes how the cached base looks. Hover must use a neutral base.
    frame.focus = 7
    draw(-1)
    draw(10)
    expect(passes.slice(-3)).toEqual([
      [15000, 'normal'],
      [15000, 'neutral'],
      [20, 'highlight'],
    ])
    const blits = alphas.length
    draw(10, true)
    expect(alphas).toHaveLength(blits)
    expect(context.globalAlpha).toBe(1)
  } finally {
    get.mockRestore()
  }
})

it('keeps large Retina viewports within budget by reducing only the cached edge resolution', () => {
  const layer = new EdgeLayer()
  const drawImage = vi.fn<(image: HTMLCanvasElement) => void>()
  const g = { drawImage } as unknown as CanvasRenderingContext2D
  const transform = vi.fn<(...values: number[]) => void>()
  const bg = { setTransform: transform } as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(bg)
  const frame = {
    ratio: 2,
    width: 1728,
    height: 1117,
    camera: { x: 0, y: 0, zoom: 1 },
    xs: Float64Array.of(10),
    ys: Float64Array.of(10),
    ink: {},
    showArrows: false,
  }
  const paint = vi.fn<() => void>()
  try {
    layer.draw(g, frame, paint)
    frame.camera.x += 10
    layer.draw(g, frame, paint)
    expect(paint).toHaveBeenCalledTimes(1)
    expect(drawImage).toHaveBeenCalledTimes(2)
    const image = drawImage.mock.calls[0]![0]
    expect(image.width * image.height).toBeLessThanOrEqual(6_000_000)
    expect(transform.mock.calls[0]![0]).toBeGreaterThanOrEqual(1.25)
    expect(transform.mock.calls[0]![0]).toBeLessThan(2)
    expect(frame.ratio).toBe(2)
  } finally {
    get.mockRestore()
  }
})

it('clears a same-size surface without reallocating pixels or position snapshots', () => {
  const layer = new EdgeLayer()
  const width = vi.spyOn(HTMLCanvasElement.prototype, 'width', 'set')
  const height = vi.spyOn(HTMLCanvasElement.prototype, 'height', 'set')
  const drawImage = vi.fn<(image: HTMLCanvasElement) => void>()
  const g = { drawImage } as unknown as CanvasRenderingContext2D
  const clearRect = vi.fn<(...args: number[]) => void>()
  const bg = { setTransform() {}, clearRect } as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(bg)
  const frame = {
    ratio: 2,
    width: 1332,
    height: 922,
    camera: { x: 0, y: 0, zoom: 1 },
    ink: {},
    showArrows: true,
    xs: new Float64Array(1500),
    ys: new Float64Array(1500),
  }
  const clone = vi.spyOn(frame.xs, 'slice')
  const paint = vi.fn<() => void>()
  try {
    for (let i = 0; i < 60; i++) {
      frame.camera.zoom += 0.01
      frame.xs[1499] = i
      layer.draw(g, frame, paint)
    }
    const image = drawImage.mock.calls[0]![0]
    expect(width).toHaveBeenCalledTimes(1)
    expect(height).toHaveBeenCalledTimes(1)
    expect(clearRect).toHaveBeenCalledTimes(59)
    expect(clearRect).toHaveBeenLastCalledWith(0, 0, image.width, image.height)
    expect(clone.mock.calls.length).toBeLessThanOrEqual(1)
    expect(paint).toHaveBeenCalledTimes(60)
    frame.xs[1499] = 60
    layer.draw(g, frame, paint)
    layer.draw(g, frame, paint)
    expect(paint).toHaveBeenCalledTimes(61)
    frame.width = 6000
    layer.draw(g, frame, paint)
    expect(image.width * image.height).toBe(0)
    expect(paint).toHaveBeenLastCalledWith(g, 40)
  } finally {
    width.mockRestore()
    height.mockRestore()
    clone.mockRestore()
    get.mockRestore()
  }
})

it('falls back to live drawing if an offscreen context is unavailable or lost', () => {
  const layer = new EdgeLayer()
  const g = { drawImage: vi.fn<() => void>() } as unknown as CanvasRenderingContext2D
  const lost = {
    setTransform() {},
    isContextLost: () => true,
  } as unknown as CanvasRenderingContext2D
  const get = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValueOnce(null)
    .mockReturnValue(lost)
  const frame = {
    ratio: 2,
    width: 900,
    height: 600,
    camera: { x: 0, y: 0, zoom: 1 },
    ink: {},
    showArrows: true,
    xs: new Float64Array(1500),
    ys: new Float64Array(1500),
  }
  const paint = vi.fn<() => void>()
  try {
    layer.draw(g, frame, paint)
    layer.draw(g, frame, paint)
    expect(paint).toHaveBeenCalledTimes(2)
    expect(paint).toHaveBeenLastCalledWith(g, 40)
    expect(g.drawImage).not.toHaveBeenCalled()
  } finally {
    get.mockRestore()
  }
})

it('scales cached curves during a pinch only while they cover the whole viewport', () => {
  const layer = new EdgeLayer()
  const drawImage =
    vi.fn<(image: HTMLCanvasElement, x: number, y: number, w: number, h: number) => void>()
  const g = { drawImage } as unknown as CanvasRenderingContext2D
  const bg = { setTransform() {}, clearRect() {} } as unknown as CanvasRenderingContext2D
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(bg)
  const path = {}
  const frame = {
    ratio: 2,
    width: 900,
    height: 600,
    camera: { x: 450, y: 300, zoom: 1 },
    xs: Float64Array.of(2, 8),
    ys: Float64Array.of(4, 6),
    ink: {},
    showArrows: true,
    path,
    zooming: false,
  }
  const paint = vi.fn<() => void>()
  const draw = () => layer.draw(g, frame, paint)
  try {
    draw()
    frame.zooming = true
    frame.camera.zoom = 1.2
    draw()
    expect(paint).toHaveBeenCalledTimes(1)
    const [image, x, y, w, h] = drawImage.mock.calls[1]!
    expect(x).toBeCloseTo(450 - (450 + 128) * 1.2)
    expect(y).toBeCloseTo(300 - (300 + 128) * 1.2)
    expect(w).toBeCloseTo((image.width * 1.2) / 2)
    expect(h).toBeCloseTo((image.height * 1.2) / 2)
    frame.camera.zoom = 0.9
    draw()
    expect(paint).toHaveBeenCalledTimes(1)
    // A zoom around one edge can expose pixels outside the padded image.
    frame.camera.x = 650
    draw()
    expect(paint).toHaveBeenLastCalledWith(g, 40)
    frame.camera.x = 450
    frame.path = {}
    draw()
    frame.path = path
    frame.xs[0] = 10
    draw()
    frame.xs[0] = 2
    frame.camera.zoom = 2
    draw()
    expect(drawImage).toHaveBeenCalledTimes(3)
    expect(paint).toHaveBeenCalledTimes(5)
    // A stationary frame always refreshes at its exact scale.
    frame.camera.zoom = 1.2
    frame.zooming = false
    draw()
    expect(paint).toHaveBeenLastCalledWith(bg, 168)
    expect(drawImage).toHaveBeenCalledTimes(4)
    expect(drawImage).toHaveBeenLastCalledWith(image, -128, -128, image.width / 2, image.height / 2)
  } finally {
    get.mockRestore()
  }
})
