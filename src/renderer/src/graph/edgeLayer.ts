import type { Camera } from './view'

interface EdgeFrame {
  width: number
  height: number
  camera: Camera
  ratio: number
  ink: object
  showArrows: boolean
  xs: Float64Array
  ys: Float64Array
}

const MARGINS = [128, 64, 32, 16]
// At most 24 MB of RGBA pixels. Draw directly on very large or high-density screens.
const MAX_PIXELS = 6_000_000

function matches(a: EdgeFrame, b: EdgeFrame, pad: number) {
  return (
    a.ink === b.ink &&
    a.ratio === b.ratio &&
    a.showArrows === b.showArrows &&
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
    const { width, height, ratio, camera, xs, ys } = frame
    const pad = MARGINS.find(
      (n) => Math.ceil((width + n * 2) * ratio) * Math.ceil((height + n * 2) * ratio) <= MAX_PIXELS,
    )
    if (pad === undefined) {
      this.cached = undefined
      return paint(g, 40)
    }
    const w = Math.ceil((width + pad * 2) * ratio)
    const h = Math.ceil((height + pad * 2) * ratio)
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
