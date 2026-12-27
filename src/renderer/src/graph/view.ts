// Graph canvas camera, geometry, hit-testing and neighbourhood helpers: pure, so canvas code only draws.
import type { GraphEdge, GraphNote } from '../../../core/graph'
import { clamp } from '../../../core/clamp'

export interface Camera {
  zoom: number
  /** Where the graph's origin is on the canvas, in CSS pixels. */
  x: number
  y: number
}

interface Positions {
  x: Float64Array
  y: Float64Array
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

/**
 * Estimate the number of one-pixel lines sharing each pixel of the overview.
 * Use the whole layout so panning across a dense area never changes a cached
 * layer's appearance. Zoom spreads the same ink over a larger area.
 */
export function edgeInk(
  notes: readonly Pick<GraphNote, 'x' | 'y'>[],
  edges: readonly Pick<GraphEdge, 'source' | 'target'>[],
  spacing: number,
) {
  if (!edges.length || notes.length <= FEW_NOTES) return () => 1
  const byCount = (spacing * notes.length) / (12 * edges.length)
  let length = 0
  for (const { source, target } of edges) {
    const from = notes[source]!
    const to = notes[target]!
    const dx = to.x - from.x
    const dy = to.y - from.y
    length += Math.sqrt(dx * dx + dy * dy)
  }
  const byLength = (0.28 * spacing * spacing * notes.length) / Math.max(1, length)
  return (zoom: number) => clamp(byLength * zoom, 0.035, clamp(byCount * zoom, 0.1, 1))
}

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
  positions?: Positions,
  indices?: ReadonlySet<number>,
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
  const live = positions?.x.length === notes.length && positions.y.length === notes.length
  for (let i = 0; i < notes.length; i++) {
    if (indices && !indices.has(i)) continue
    const x = live ? positions.x[i]! : notes[i]!.x
    const y = live ? positions.y[i]! : notes[i]!.y
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  // Route and focus sets can outlive a filter response by one frame.
  // A stale selection must never project the camera to NaN.
  if (indices && minX === Infinity) return fitCamera(notes, width, height, margin, positions)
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
  positions?: Positions,
  radii?: Float64Array,
): number {
  const live = positions?.x.length === notes.length && positions.y.length === notes.length
  const cached = radii?.length === notes.length ? radii : undefined
  const most = cached ? 0 : notes.reduce((m, n) => Math.max(m, n.links), 0)
  const zScale = clamp(camera.zoom, 0.72, 1.15)
  let found = -1
  let best = Infinity
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]!
    const dx = camera.x + (live ? positions.x[i]! : note.x) * camera.zoom - px
    const dy = camera.y + (live ? positions.y[i]! : note.y) * camera.zoom - py
    const distance2 = dx * dx + dy * dy
    if (distance2 >= best) continue
    const radius = (cached ? cached[i]! : dotRadius(note, most)) * zScale + slop
    if (distance2 <= radius * radius) {
      best = distance2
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
    const a = Array.isArray(edge) ? edge[0] : edge.source
    const b = Array.isArray(edge) ? edge[1] : edge.target
    if (a === at) out.add(b)
    else if (b === at) out.add(a)
  }
  return out
}

/** Camera movement changes coordinates but not label priority. Sort by degree
 * only once, then move selected notes and their neighbors to the front. */
export class LabelOrder {
  private readonly ranked: number[]
  private last?: {
    hovered: number
    keyboard: number
    focus: number
    near: ReadonlySet<number> | undefined
    order: number[]
  }

  constructor(notes: readonly Pick<GraphNote, 'links'>[]) {
    this.ranked = notes.map((_, i) => i).sort((a, b) => notes[b]!.links - notes[a]!.links)
  }

  order(hovered: number, keyboard: number, focus: number, near: ReadonlySet<number> | undefined) {
    if (!near && hovered < 0 && keyboard < 0 && focus < 0) return this.ranked
    const last = this.last
    if (
      last &&
      last.hovered === hovered &&
      last.keyboard === keyboard &&
      last.focus === focus &&
      last.near === near
    )
      return last.order
    const front: number[] = []
    const rest: number[] = []
    for (const index of [hovered, keyboard, focus]) {
      if (index >= 0 && index < this.ranked.length && !front.includes(index)) front.push(index)
    }
    for (const index of this.ranked) {
      if (index === hovered || index === keyboard || index === focus) continue
      if (near?.has(index)) front.push(index)
      else rest.push(index)
    }
    const order = front.concat(rest)
    this.last = { hovered, keyboard, focus, near, order }
    return order
  }
}

// Boxes are at most one label high. Only the three adjacent rows can intersect a candidate.
export class LabelRows {
  readonly height: number
  // Four coordinates per visible box. Keep the screen rows between frames
  // so panning does not allocate a box object per node per frame.
  private rows = new Map<number, { bounds: number[]; used: number }>()

  constructor(height: number) {
    this.height = height
  }

  clear() {
    // Retain capacity for occupied screen rows. Drop cold rows after a
    // frame so a moving cluster cannot leave a full array on every row.
    for (const [key, row] of this.rows) {
      if (row.used === 0) this.rows.delete(key)
      else {
        if (row.bounds.length > Math.max(256, row.used * 4)) row.bounds.length = row.used
        row.used = 0
      }
    }
  }

  addDot(x: number, y: number, radius: number) {
    const r = Math.min(this.height / 2, radius)
    this.add(x - r, y - r, r * 2, r * 2)
  }

  add(x: number, y: number, width: number, height = this.height) {
    const key = Math.floor(y / this.height)
    let row = this.rows.get(key)
    if (!row) this.rows.set(key, (row = { bounds: [], used: 0 }))
    const { bounds, used } = row
    bounds[used] = x
    bounds[used + 1] = y
    bounds[used + 2] = x + width
    bounds[used + 3] = y + height
    row.used += 4
  }

  overlaps(x: number, y: number, width: number): boolean {
    const key = Math.floor(y / this.height)
    for (let i = key - 1; i <= key + 1; i++) {
      const row = this.rows.get(i)
      if (!row) continue
      const { bounds, used } = row
      for (let j = 0; j < used; j += 4) {
        if (
          x < bounds[j + 2]! &&
          x + width > bounds[j]! &&
          bounds[j + 1]! < y + this.height &&
          y < bounds[j + 3]!
        )
          return true
      }
    }
    return false
  }
}
