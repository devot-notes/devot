import type { GraphEdge } from '../../../core/graph'
import { neighbourhood, type Camera } from './view'

interface EdgeFrame {
  width: number
  height: number
  camera: Camera
  ratio: number
  ink: object
  showArrows: boolean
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

function matches(a: EdgeFrame, b: EdgeFrame, pad: number) {
  return (
    a.ink === b.ink &&
    a.ratio === b.ratio &&
    a.showArrows === b.showArrows &&
    a.focus === b.focus &&
    a.path === b.path &&
    a.width === b.width &&
    a.height === b.height &&
    a.camera.zoom === b.camera.zoom &&
    Math.abs(a.camera.x - b.camera.x) <= pad &&
    Math.abs(a.camera.y - b.camera.y) <= pad &&
    a.xs.length === b.xs.length &&
    a.xs.every((x, i) => x === b.xs[i] && a.ys[i] === b.ys[i])
  )
}

/** One surface per graph snapshot. Only the edges move as a bitmap, with text and dots painted live. */
export class EdgeLayer {
  private cached: { image: HTMLCanvasElement; frame: EdgeFrame } | undefined

  draw(
    g: CanvasRenderingContext2D,
    frame: EdgeFrame,
    paint: (ctx: CanvasRenderingContext2D, margin: number) => void,
  ) {
    const { camera, xs, ys } = frame
    const size = surface(frame.width, frame.height, frame.ratio)
    if (!size) {
      this.cached = undefined
      return paint(g, 40)
    }
    const { w, h, pad, ratio } = size
    if (!this.cached || !matches(this.cached.frame, frame, pad)) {
      const image = this.cached?.image ?? document.createElement('canvas')
      this.cached = undefined
      image.width = w
      image.height = h
      const bg = image.getContext('2d')
      if (!bg) return paint(g, 40)
      bg.setTransform(ratio, 0, 0, ratio, pad * ratio, pad * ratio)
      paint(bg, pad + 40)
      this.cached = {
        image,
        frame: { ...frame, camera: { ...camera }, xs: xs.slice(), ys: ys.slice() },
      }
    }
    const origin = this.cached.frame.camera
    g.drawImage(
      this.cached.image,
      camera.x - origin.x - pad,
      camera.y - origin.y - pad,
      w / ratio,
      h / ratio,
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
