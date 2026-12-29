import type { GraphEdge } from '../../../core/graph'
import { neighbourhood, type Camera } from './view'

interface EdgeFrame {
  width: number
  height: number
  camera: Camera
  ratio: number
  ink: object
  showArrows: boolean
  zooming?: boolean
  focus?: number
  path?: object | undefined
  xs: Float64Array
  ys: Float64Array
}

const MARGINS = [128, 64, 32, 16]
// At most 24 MB of RGBA pixels. The foreground always stays at the display's
// native resolution. Only the background curves may use a lower resolution.
const MAX_PIXELS = 6_000_000

function surface(width: number, height: number, density: number) {
  for (const ratio of [density, 2, 1.75, 1.5, 1.25]) {
    if (ratio > density) continue
    for (const pad of MARGINS) {
      const w = Math.ceil((width + pad * 2) * ratio)
      const h = Math.ceil((height + pad * 2) * ratio)
      if (w * h <= MAX_PIXELS) return { w, h, pad, ratio }
    }
  }
  return undefined
}

// A wheel gesture may temporarily rescale a nearby cached image. Only reuse
// it when its padding still covers every viewport edge. At rest paint exactly.
function reusableScale(a: EdgeFrame, b: EdgeFrame, pad: number) {
  const scale = b.camera.zoom / a.camera.zoom
  if (scale !== 1 && (!b.zooming || scale < 0.75 || scale > 1.33)) return 0
  const left = b.camera.x - (a.camera.x + pad) * scale
  const top = b.camera.y - (a.camera.y + pad) * scale
  if (
    left > 0 ||
    top > 0 ||
    left + (a.width + pad * 2) * scale < b.width ||
    top + (a.height + pad * 2) * scale < b.height
  )
    return 0
  return a.ink === b.ink &&
    a.ratio === b.ratio &&
    a.showArrows === b.showArrows &&
    a.focus === b.focus &&
    a.path === b.path &&
    a.width === b.width &&
    a.height === b.height &&
    a.xs.length === b.xs.length &&
    a.xs.every((x, i) => x === b.xs[i] && a.ys[i] === b.ys[i])
    ? scale
    : 0
}

function snapshot(values: Float64Array, previous?: Float64Array) {
  if (!previous || previous.length !== values.length) return values.slice()
  previous.set(values)
  return previous
}

/** One surface per graph snapshot. Only the edges move as a bitmap, with text and dots painted live. */
export class EdgeLayer {
  private cached:
    | { image: HTMLCanvasElement; context: CanvasRenderingContext2D; frame: EdgeFrame }
    | undefined

  release() {
    // Explicitly drop the backing store while the old graph is still awaiting GC.
    if (this.cached) this.cached.image.width = 0
    this.cached = undefined
  }

  draw(
    g: CanvasRenderingContext2D,
    frame: EdgeFrame,
    paint: (ctx: CanvasRenderingContext2D, margin: number) => void,
  ) {
    const { camera, xs, ys } = frame
    const size = surface(frame.width, frame.height, frame.ratio)
    const previous = this.cached
    if (!size || previous?.context.isContextLost?.()) {
      this.release()
      return paint(g, 40)
    }
    const { w, h, pad, ratio } = size
    const scale = previous ? reusableScale(previous.frame, frame, pad) : 0
    if (!this.cached || !scale) {
      if (frame.zooming) return paint(g, 40)
      const image = previous?.image ?? document.createElement('canvas')
      this.cached = undefined
      // Assigning a dimension, even its current value, resets the backing
      // store. A normal repaint only needs a clear in device coordinates.
      const resized = image.width !== w || image.height !== h
      if (image.width !== w) image.width = w
      if (image.height !== h) image.height = h
      const bg = previous?.context ?? image.getContext('2d')
      if (!bg || bg.isContextLost?.()) {
        image.width = 0
        return paint(g, 40)
      }
      if (previous && !resized) {
        bg.setTransform(1, 0, 0, 1, 0, 0)
        bg.clearRect(0, 0, w, h)
      }
      bg.setTransform(ratio, 0, 0, ratio, pad * ratio, pad * ratio)
      paint(bg, pad + 40)
      this.cached = {
        image,
        context: bg,
        frame: {
          ...frame,
          camera: { ...camera },
          xs: snapshot(xs, previous?.frame.xs),
          ys: snapshot(ys, previous?.frame.ys),
        },
      }
    }
    const origin = this.cached.frame.camera
    const by = scale || 1
    g.drawImage(
      this.cached.image,
      camera.x - (origin.x + pad) * by,
      camera.y - (origin.y + pad) * by,
      (w / ratio) * by,
      (h / ratio) * by,
    )
  }
}

const DENSE_EDGES = 2_000

export type PaintEdges = (
  ctx: CanvasRenderingContext2D,
  margin: number,
  edges: readonly GraphEdge[],
  pass: 'normal' | 'neutral' | 'highlight',
) => void

/** Index once per dense layout. Moving the spotlight only changes its incident
 * curves. Fade the shared neutral surface, then paint those curves at full
 * contrast. A fixed two-hop focus has its own cache key and shares the same
 * single-surface memory budget. */
export class EdgeScene {
  private readonly layer = new EdgeLayer()
  private readonly byNode: GraphEdge[][] | undefined
  private hover?: { center: number; nodes: Set<number> }
  private focus?: { center: number; nodes: Set<number> }

  constructor(private readonly edges: readonly GraphEdge[]) {
    if (edges.length < DENSE_EDGES) return
    this.byNode = []
    for (const edge of edges) {
      ;(this.byNode[edge.source] ??= []).push(edge)
      ;(this.byNode[edge.target] ??= []).push(edge)
    }
  }

  release() {
    this.layer.release()
  }

  get dense() {
    return this.byNode !== undefined
  }

  near(spotlight: number, focus: number) {
    if (spotlight >= 0) {
      if (this.hover?.center !== spotlight) {
        this.hover = {
          center: spotlight,
          nodes: neighbourhood(this.incident(spotlight), spotlight),
        }
      }
      return this.hover.nodes
    }
    if (focus < 0) return undefined
    if (this.focus?.center !== focus) {
      const direct = neighbourhood(this.incident(focus), focus)
      const nodes = new Set(direct)
      for (const { source, target } of this.edges) {
        if (direct.has(source)) nodes.add(target)
        if (direct.has(target)) nodes.add(source)
      }
      this.focus = { center: focus, nodes }
    }
    return this.focus.nodes
  }

  incident(center: number) {
    return this.byNode ? (this.byNode[center] ?? []) : this.edges
  }

  draw(
    g: CanvasRenderingContext2D,
    frame: EdgeFrame,
    center: number,
    moving: boolean,
    paint: PaintEdges,
  ) {
    if (!this.byNode || moving) return paint(g, 40, this.edges, 'normal')
    if (center < 0) {
      return this.layer.draw(g, frame, (ctx, margin) => paint(ctx, margin, this.edges, 'normal'))
    }
    const alpha = g.globalAlpha
    try {
      g.globalAlpha = alpha * 0.16
      this.layer.draw(g, { ...frame, focus: -1 }, (ctx, margin) =>
        paint(ctx, margin, this.edges, 'neutral'),
      )
    } finally {
      g.globalAlpha = alpha
    }
    paint(g, 40, this.incident(center), 'highlight')
  }
}
