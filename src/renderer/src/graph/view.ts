// Graph canvas camera, geometry, hit-testing and neighbourhood helpers: pure, so canvas code only draws.
import type { GraphEdge, GraphNote } from '../../../core/graph'
import { clamp } from '../../../core/clamp'

export interface Camera {
  zoom: number
  /** Where the graph's origin is on the canvas, in CSS pixels. */
  x: number
  y: number
}

export interface FitInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 4
/** A note's dot, in CSS pixels at zoom 1; a much linked note's grows up to twice it. */
export const DOT = 4
/** Labels show for every note from this zoom up, or for a graph this small at any zoom. */
export const LABEL_ZOOM = 1.15
export const FEW_NOTES = 40

const clampZoom = (zoom: number) => clamp(zoom, MIN_ZOOM, MAX_ZOOM)

export function dotRadius(
  note: Pick<GraphNote, 'links'> & Partial<Pick<GraphNote, 'kind' | 'isOrphan'>>,
  most: number,
): number {
  if (note.kind === 'tag') return DOT * 1.2
  if (note.kind === 'unresolved') return DOT * 0.95
  if (note.isOrphan) return DOT
  return DOT * (1 + (most > 0 ? Math.sqrt(note.links / most) : 0))
}

/**
 * The camera that fits every note inside `width` by `height` respecting `margin` (a uniform number
 * or per-side `FitInsets`, e.g. to keep the graph clear of a floating controls drawer).
 */
export function fitCamera(
  notes: readonly Pick<GraphNote, 'x' | 'y'>[],
  width: number,
  height: number,
  margin: number | FitInsets,
): Camera {
  const insets: FitInsets =
    typeof margin === 'number'
      ? { top: margin, right: margin, bottom: margin, left: margin }
      : margin
  const usableW = Math.max(1, width - insets.left - insets.right)
  const usableH = Math.max(1, height - insets.top - insets.bottom)
  const centerX = insets.left + usableW / 2
  const centerY = insets.top + usableH / 2
  if (notes.length === 0) return { zoom: 1, x: centerX, y: centerY }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const { x, y } of notes) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  const zoom = clampZoom(
    Math.min(1.5, usableW / Math.max(1, maxX - minX), usableH / Math.max(1, maxY - minY)),
  )
  return {
    zoom,
    x: centerX - ((minX + maxX) / 2) * zoom,
    y: centerY - ((minY + maxY) / 2) * zoom,
  }
}

/** The camera zoomed by `factor` about the canvas point (`px`, `py`), which stays where it is. */
export function zoomAt(camera: Camera, factor: number, px: number, py: number): Camera {
  const zoom = clampZoom(camera.zoom * factor)
  const by = zoom / camera.zoom
  return { zoom, x: px - (px - camera.x) * by, y: py - (py - camera.y) * by }
}

export const toScreen = (camera: Camera, note: Pick<GraphNote, 'x' | 'y'>) => ({
  x: camera.x + note.x * camera.zoom,
  y: camera.y + note.y * camera.zoom,
})

export const toWorld = (camera: Camera, px: number, py: number) => ({
  x: (px - camera.x) / camera.zoom,
  y: (py - camera.y) / camera.zoom,
})

/** Gentle quadratic Bezier control point between two screen points. */
export function curveControl(
  a: { x: number; y: number },
  b: { x: number; y: number },
  bend: number,
): { x: number; y: number } {
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  return {
    x: mx - (b.y - a.y) * bend,
    y: my + (b.x - a.x) * bend,
  }
}

/** The note whose dot is under the canvas point, the nearest when dots overlap; -1 when none is within `slop` pixels. */
export function noteAt(
  notes: readonly (Pick<GraphNote, 'x' | 'y' | 'links'> &
    Partial<Pick<GraphNote, 'kind' | 'isOrphan'>>)[],
  camera: Camera,
  px: number,
  py: number,
  slop = 5,
): number {
  const most = notes.reduce((m, n) => Math.max(m, n.links), 0)
  const zScale = clamp(camera.zoom, 0.72, 1.15)
  let found = -1
  let best = Infinity
  for (const [i, note] of notes.entries()) {
    const at = toScreen(camera, note)
    const d = Math.hypot(at.x - px, at.y - py)
    if (d <= dotRadius(note, most) * zScale + slop && d < best) {
      best = d
      found = i
    }
  }
  return found
}

/** The nodes linked with `at`, itself included; accepts either `[a, b]` pairs or `GraphEdge` items. */
export function neighbourhood(
  links: readonly ([number, number] | Pick<GraphEdge, 'source' | 'target'>)[],
  at: number,
): Set<number> {
  const out = new Set([at])
  for (const edge of links) {
    const [a, b] = Array.isArray(edge) ? [edge[0]!, edge[1]!] : [edge.source, edge.target]
    if (a === at) out.add(b)
    else if (b === at) out.add(a)
  }
  return out
}
