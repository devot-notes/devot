// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { EdgeLayer } from './edgeLayer'

it('reuses a dense pan only within the pad and invalidates for zoom, motion, paint and size', () => {
  const layer = new EdgeLayer()
  const g = { drawImage: vi.fn<() => void>() } as unknown as CanvasRenderingContext2D
  const bg = { setTransform: vi.fn<() => void>() } as unknown as CanvasRenderingContext2D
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
    frame.width = 5000
    draw()
    expect(paint).toHaveBeenLastCalledWith(g, 40)
    expect(g.drawImage).toHaveBeenCalledTimes(10)
  } finally {
    get.mockRestore()
  }
})
