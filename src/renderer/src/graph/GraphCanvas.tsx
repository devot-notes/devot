import type { LoadPreview } from '../notePreview'
import { GraphPeek, type PeekHandle } from './GraphPeek'
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type FocusEvent,
  type MouseEvent,
} from 'react'
import { clamp } from '../../../core/clamp'
import {
  stepGraphPhysics,
  type GraphColorKey,
  type GraphEdgeKind,
  type GraphForceConfig,
  type GraphNote,
  type GraphView,
} from '../../../core/graph'
import { t } from '../i18n'
import type { LinkPath } from './linkPath'
import { EdgeScene, type PaintEdges } from './edgeLayer'
import { motionReduced } from '../motionPreference'
import { useStable } from '../stable'
import { shownAppearance, subscribeAppearance } from '../theme/appearance'
import { tagInk } from '../theme/tagInk'
import {
  curveControl,
  dotRadius,
  edgeInk,
  FEW_NOTES,
  fitCamera,
  LABEL_ZOOM,
  LabelOrder,
  noteAt,
  LabelRows,
  toWorld,
  zoomAt,
  type Camera,
  type FitInsets,
} from './view'

export interface GraphViewport {
  camera: Camera
  width: number
  height: number
  selected: string
}

export interface GraphCanvasHandle {
  timeline: (through: ReadonlySet<string> | undefined) => void
  capture: (selected: string) => GraphViewport | undefined
  fit: () => void
  fitPath: (indices: ReadonlySet<number>) => void
  zoomBy: (factor: number) => void
  focusCanvas: () => void
}

export type GraphInteraction =
  | { kind: 'idle'; hovered: number }
  | {
      kind: 'panning'
      pointerId: number
      startX: number
      startY: number
      startCamera: Camera
      moved: boolean
    }
  | {
      kind: 'draggingNode'
      pointerId: number
      nodeIndex: number
      startX: number
      startY: number
      moved: boolean
    }

type PhysicsState = { kind: 'settled' } | { kind: 'running'; alpha: number; rafId: number }

const ZOOM_STEP = 1.25
const ZOOM_SETTLE_MS = 110
const PAN_STEP = 56
const CLICK_SLOP = 4
const SETTLE_ALPHA = 0.015
const REDUCE_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

interface GraphInk {
  surface: string
  edge: string
  edgeActive: string
  edgeSemantic: string
  edgeSemanticActive: string
  node: string
  nodeHub: string
  nodeOrphan: string
  nodeTag: string
  nodeUnresolved: string
  focus: string
  focusRing: string
  label: string
  labelActive: string
  pillBg: string
  pillEdge: string
  font: string
  fontMedium: string
  fontSemibold: string
  palette: Record<string, string>
  status: Record<string, string>
}

function readInk(el: HTMLElement): GraphInk {
  const s = getComputedStyle(el)
  const tok = (name: string, fallback = '') => s.getPropertyValue(name).trim() || fallback
  const family = tok('--font-sans', 'system-ui, sans-serif')
  const caption = tok('--font-size-caption', '11px')
  return {
    surface: tok('--color-surface-editor', tok('--color-surface-canvas')),
    edge: tok('--color-graph-edge', tok('--color-line-control')),
    edgeActive: tok('--color-graph-edge-active', tok('--color-text-secondary')),
    edgeSemantic: tok('--color-graph-edge-semantic', tok('--color-accent-fill')),
    edgeSemanticActive: tok('--color-graph-edge-semantic-active', tok('--color-accent-fill')),
    node: tok('--color-graph-node', tok('--color-text-tertiary')),
    nodeHub: tok('--color-graph-node-hub', tok('--color-text-primary')),
    nodeOrphan: tok('--color-graph-node-orphan', tok('--color-text-tertiary')),
    nodeTag: tok('--color-graph-node-tag', tok('--color-text-secondary')),
    nodeUnresolved: tok('--color-graph-node-unresolved', tok('--color-text-tertiary')),
    focus: tok('--color-accent-fill', tok('--color-text-primary')),
    focusRing: tok('--color-focus-ring', tok('--color-accent-fill')),
    label: tok('--color-text-secondary'),
    labelActive: tok('--color-text-primary'),
    pillBg: tok('--color-graph-pill-bg', tok('--color-surface-glass-bar')),
    pillEdge: tok('--color-line-glass-edge', tok('--color-line-hairline')),
    font: `400 ${caption} ${family}`,
    fontMedium: `500 ${caption} ${family}`,
    fontSemibold: `600 ${caption} ${family}`,
    palette: {
      blue: tok('--color-graph-palette-blue', tok('--color-tag-blue')),
      purple: tok('--color-graph-palette-purple', tok('--color-tag-purple')),
      green: tok('--color-graph-palette-green', tok('--color-tag-green')),
      orange: tok('--color-graph-palette-orange', tok('--color-tag-orange')),
      yellow: tok('--color-graph-palette-yellow', tok('--color-tag-yellow')),
      pink: tok('--color-graph-palette-pink', tok('--color-tag-pink')),
      red: tok('--color-graph-palette-red', tok('--color-tag-red')),
      gray: tok('--color-graph-palette-gray', tok('--color-tag-gray')),
    },
    status: {
      none: tok('--color-graph-node', tok('--color-text-tertiary')),
      active: tok('--color-status-active-mark', tok('--color-accent-fill')),
      on_hold: tok('--color-status-hold-mark', tok('--color-graph-palette-orange')),
      completed: tok('--color-status-done-mark', tok('--color-graph-palette-green')),
      dropped: tok('--color-status-dropped-mark', tok('--color-graph-palette-red')),
    },
  }
}

function resolveColorStyle(color: GraphColorKey, ink: GraphInk): string {
  if (color === 'focus') return ink.focus
  if (color === 'hub') return ink.nodeHub
  if (color === 'orphan') return ink.nodeOrphan
  if (color === 'tag') return ink.nodeTag
  if (color === 'unresolved') return ink.nodeUnresolved
  if (color === 'default') return ink.node
  if (color.startsWith('palette:')) {
    return ink.palette[color.slice('palette:'.length)] ?? ink.node
  }
  if (color.startsWith('status:')) {
    return ink.status[color.slice('status:'.length)] ?? ink.node
  }
  if (color.startsWith('custom:')) {
    const hex = color.slice('custom:'.length)
    return tagInk(hex, shownAppearance()).icon
  }
  return ink.node
}

const ARROW_DEPTH = Math.cos(0.42)
const ARROW_HALF_WIDTH = Math.sin(0.42)

function drawArrowhead(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  control: { x: number; y: number },
  radius: number,
  size: number,
) {
  // The tangent already gives the direction. Use its unit vector to draw
  // the same triangle without converting to angles and back per endpoint.
  const dx = x - control.x
  const dy = y - control.y
  const length = Math.sqrt(dx * dx + dy * dy)
  const ux = length ? dx / length : 1
  const uy = length ? dy / length : 0
  const tipX = x - ux * radius
  const tipY = y - uy * radius
  const baseX = tipX - ux * ARROW_DEPTH * size
  const baseY = tipY - uy * ARROW_DEPTH * size
  const halfWidth = ARROW_HALF_WIDTH * size
  g.beginPath()
  g.moveTo(tipX, tipY)
  g.lineTo(baseX - uy * halfWidth, baseY + ux * halfWidth)
  g.lineTo(baseX + uy * halfWidth, baseY - ux * halfWidth)
  g.closePath()
  g.fill()
}

function paintBuffers(view?: GraphView) {
  const count = view?.notes.length ?? 0
  const most = view?.notes.reduce((m, n) => Math.max(m, n.links), 0) ?? 0
  const baseRadii = new Float64Array(count)
  if (view) for (let i = 0; i < count; i++) baseRadii[i] = dotRadius(view.notes[i]!, most)
  // Estimate the typical grid spacing of a centered disk from the mean
  // squared radius. Unlike a bounding box this resists isolated outliers.
  const extent = view?.notes.reduce((sum, n) => sum + n.x * n.x + n.y * n.y, 0) ?? 0
  const spacing = count > FEW_NOTES ? Math.sqrt(8 * extent) / count : Infinity
  return {
    spacing,
    opacity: edgeInk(view?.notes ?? [], view?.edges ?? [], spacing),
    screenX: new Float64Array(count),
    screenY: new Float64Array(count),
    radii: new Float64Array(count),
    styles: new Array<string>(count),
    baseStyles: new Array<string>(count),
    ink: undefined as GraphInk | undefined,
    baseRadii,
    scene: new EdgeScene(view?.edges ?? []),
    labels: new LabelOrder(view?.notes ?? []),
    placed: new LabelRows(15),
    obstacles: count > FEW_NOTES ? new LabelRows(15) : undefined,
    widths: new Map<string, Map<string, number>>(),
  }
}

function drawGraph(
  buffers: ReturnType<typeof paintBuffers>,
  canvas: HTMLCanvasElement,
  view: GraphView,
  xs: Float64Array,
  ys: Float64Array,
  camera: Camera,
  hovered: number,
  keyboardSelected: number,
  focus: string | undefined,
  showArrows: boolean,
  ink: GraphInk,
  untitled: string,
  compact: boolean,
  path: LinkPath | undefined,
  through: ReadonlySet<string> | undefined,
  moving = false,
  zooming = false,
) {
  const ratio = window.devicePixelRatio || 1
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (width <= 0 || height <= 0) return
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio)
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio)
  const g = canvas.getContext('2d')
  if (!g) return

  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.clearRect(0, 0, width, height)

  const { notes } = view
  const count = notes.length
  if (count === 0) return

  const focusIdx = focus !== undefined ? notes.findIndex((n) => n.id === focus) : -1
  const spotlightCenter = hovered >= 0 ? hovered : keyboardSelected >= 0 ? keyboardSelected : -1
  const route = spotlightCenter < 0 ? path : undefined
  // Current edges stay cached. The timeline only changes node emphasis.
  const dates = spotlightCenter < 0 && !route ? through : undefined
  const near = route?.nodes ?? buffers.scene.near(spotlightCenter, compact ? -1 : focusIdx)
  const { baseRadii, baseStyles } = buffers
  if (buffers.ink !== ink) {
    buffers.ink = ink
    for (let i = 0; i < count; i++) baseStyles[i] = resolveColorStyle(notes[i]!.color, ink)
  }
  const spacing = buffers.spacing * camera.zoom
  // In a crowded overview shrink visual marks without shrinking pointer
  // targets. Restore the full treatment when zooming into a neighborhood.
  const zScale = clamp(spacing / 32, 0.35, clamp(camera.zoom, 0.72, 1.15))
  const edgeOpacity = buffers.opacity(camera.zoom)
  const { obstacles, placed } = buffers
  obstacles?.clear()
  placed.clear()
  const { screenX, screenY, radii, styles } = buffers
  for (let i = 0; i < count; i += 1) {
    const note = notes[i]!
    screenX[i] = camera.x + xs[i]! * camera.zoom
    screenY[i] = camera.y + ys[i]! * camera.zoom
    radii[i] = baseRadii[i]! * zScale
    styles[i] =
      note.id === focus || i === hovered || i === keyboardSelected ? ink.focus : baseStyles[i]!
  }

  const paintEdges: PaintEdges = (ctx, margin, lines, pass) => {
    // Moving dense layouts cannot reuse the static surface. Batch neighboring
    // strokes of one style, keeping individual arrows on the highlighted paths.
    const batchBackground = (moving || zooming) && buffers.scene.dense
    const layerOpacity = pass === 'neutral' ? ctx.globalAlpha : 1
    // Keep the per-curve strokes and alpha blending of a settled graph
    // while avoiding native canvas state changes for every identical edge.
    ctx.save()
    let pending = 0
    let kind: GraphEdgeKind | undefined
    let active = false
    const flush = () => {
      if (!pending) return
      ctx.stroke()
      pending = 0
    }
    for (const edge of lines) {
      const a = edge.source
      const b = edge.target
      const ax = screenX[a]!
      const ay = screenY[a]!
      const bx = screenX[b]!
      const by = screenY[b]!
      if (
        Math.max(ax, bx) < -margin ||
        Math.min(ax, bx) > width + margin ||
        Math.max(ay, by) < -margin ||
        Math.min(ay, by) > height + margin
      ) {
        continue
      }
      const isActive =
        pass === 'highlight' ||
        (pass === 'normal' &&
          (spotlightCenter >= 0
            ? a === spotlightCenter || b === spotlightCenter
            : route
              ? route.edges.has(edge)
              : near !== undefined && near.has(a) && near.has(b)))
      const dimmed = pass === 'normal' && near !== undefined && !isActive
      const ctrl = curveControl(
        { x: ax, y: ay },
        { x: bx, y: by },
        edge.kind === 'semantic' ? 0.14 : 0.08,
      )

      const batch = batchBackground && !isActive
      if (kind !== edge.kind || active !== isActive) {
        flush()
        if (edge.kind === 'semantic') {
          ctx.setLineDash([2.5, 4])
          ctx.strokeStyle = isActive ? ink.edgeSemanticActive : ink.edgeSemantic
          ctx.lineWidth = isActive ? 1.5 : 1.15
        } else if (edge.kind === 'tag') {
          ctx.setLineDash([2, 3])
          ctx.strokeStyle = isActive ? ink.edgeActive : ink.edge
          ctx.lineWidth = isActive ? 1.2 : 0.9
        } else {
          if (kind && kind !== 'link') ctx.setLineDash([])
          ctx.strokeStyle = isActive ? ink.edgeActive : ink.edge
          ctx.lineWidth = isActive ? 1.5 : 1
          if (showArrows && !dimmed) ctx.fillStyle = isActive ? ink.edgeActive : ink.edge
        }
        ctx.globalAlpha = isActive ? 1 : layerOpacity * (dimmed ? edgeOpacity * 0.16 : edgeOpacity)
        kind = edge.kind
        active = isActive
      }
      if (!pending) ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.quadraticCurveTo(ctrl.x, ctrl.y, bx, by)
      if (batch) {
        if (++pending === 128) flush()
        continue
      }
      ctx.stroke()

      if (showArrows && edge.kind === 'link' && !dimmed) {
        const size = isActive ? 5.5 : 4.5
        drawArrowhead(ctx, bx, by, ctrl, radii[b]! + 3, size)
        if (edge.bidirectional) drawArrowhead(ctx, ax, ay, ctrl, radii[a]! + 3, size)
      }
    }
    flush()
    ctx.restore()
  }

  buffers.scene.draw(
    g,
    {
      width,
      height,
      camera,
      xs,
      ys,
      ink,
      ratio,
      showArrows,
      zooming,
      focus: compact ? -1 : focusIdx,
      path: route,
    },
    spotlightCenter,
    moving,
    paintEdges,
  )

  // 2. Nodes with knock-out surface halo, hub orbits, hollow orphans, tag diamonds, unresolved rings
  for (let i = 0; i < count; i += 1) {
    const sx = screenX[i]!
    const sy = screenY[i]!
    const r = radii[i]!
    if (sx < -r - 12 || sy < -r - 12 || sx > width + r + 12 || sy > height + r + 12) continue
    const note = notes[i]!
    const isHov = i === hovered
    const isKb = i === keyboardSelected
    const isFocus = note.id === focus
    if (!route || route.nodes.has(i)) obstacles?.addDot(sx, sy, r)
    const isHub = note.kind === 'note' && note.links >= 4
    const dimmed = (near !== undefined && !near.has(i)) || !!(dates && !dates.has(note.id))
    const fill = styles[i]!

    g.save()
    if (dimmed) g.globalAlpha = 0.22

    // Subtle double-ring orbit for hubs, focus, hover, or keyboard selection
    if ((isHub && !compact && spacing >= 26) || isFocus || isHov || isKb) {
      g.beginPath()
      g.arc(sx, sy, r + (isHov || isKb ? 4.5 : 3.2), 0, Math.PI * 2)
      g.strokeStyle = isKb ? ink.focusRing : fill
      g.lineWidth = isKb ? 2 : isFocus || isHov ? 1.5 : 1
      g.globalAlpha = dimmed ? 0.14 : isKb ? 0.9 : isFocus || isHov ? 0.42 : 0.24
      g.stroke()
      g.globalAlpha = dimmed ? 0.22 : 1
    }

    if (note.kind === 'tag') {
      // Tag diamond
      const d = r + 1
      g.beginPath()
      g.moveTo(sx, sy - d)
      g.lineTo(sx + d, sy)
      g.lineTo(sx, sy + d)
      g.lineTo(sx - d, sy)
      g.closePath()
      if (ink.surface) {
        g.strokeStyle = ink.surface
        g.lineWidth = 3
        g.stroke()
      }
      g.fillStyle = fill
      g.fill()
    } else if (note.kind === 'unresolved') {
      // Unresolved dashed hollow circle
      if (ink.surface) {
        g.beginPath()
        g.arc(sx, sy, r + 1.2, 0, Math.PI * 2)
        g.fillStyle = ink.surface
        g.fill()
      }
      g.beginPath()
      g.arc(sx, sy, r, 0, Math.PI * 2)
      g.setLineDash([2.2, 2.2])
      g.strokeStyle = fill
      g.lineWidth = 1.4
      g.stroke()
    } else if (note.isOrphan && !isFocus && !isHov && !isKb) {
      // Hollow quiet ring for orphan notes
      g.beginPath()
      g.arc(sx, sy, r, 0, Math.PI * 2)
      if (ink.surface) {
        g.fillStyle = ink.surface
        g.fill()
      }
      g.strokeStyle = fill
      g.lineWidth = 1.5
      g.stroke()
    } else {
      // Standard note or hub dot with crisp surface knock-out ring
      g.beginPath()
      g.arc(sx, sy, r, 0, Math.PI * 2)
      if (ink.surface) {
        g.strokeStyle = ink.surface
        g.lineWidth = 2.6
        g.stroke()
      }
      g.fillStyle = fill
      g.fill()
    }
    g.restore()
  }

  // 3. Labels with priority-ordered AABB collision avoidance & canvas-halo readability
  const everyLabel =
    compact ||
    camera.zoom >= LABEL_ZOOM ||
    count <= FEW_NOTES ||
    (near !== undefined && near.size <= 16)
  const order = buffers.labels.order(hovered, keyboardSelected, focusIdx, near)
  g.textAlign = 'center'
  g.textBaseline = 'top'
  // Reading back g.font serializes CSS and setting it reparses a font.
  // Most dense labels are rejected by collision checks before drawing.
  let currentFont = ''
  const selectFont = (font: string) => {
    if (font === currentFont) return
    g.font = font
    currentFont = font
  }

  for (const i of order) {
    const note = notes[i]!
    const isHov = i === hovered
    const isKb = i === keyboardSelected
    const isFocus = note.id === focus
    const isNear = near?.has(i) ?? false
    const isHub = note.links >= 4 || note.kind === 'tag'
    if ((route && !isNear) || (dates && !dates.has(note.id))) continue
    const shown = everyLabel || isHov || isKb || isFocus || isNear || (!compact && isHub)
    if (!shown) continue
    const sx = screenX[i]!
    const sy = screenY[i]!
    if (sx < -120 || sy < -24 || sx > width + 120 || sy > height + 24) continue
    const label = note.title || untitled
    const r = radii[i]!
    const font = isHov || isKb || isFocus ? ink.fontSemibold : isHub ? ink.fontMedium : ink.font
    let widths = buffers.widths.get(font)
    if (!widths) {
      widths = new Map()
      buffers.widths.set(font, widths)
    }
    let tw = widths.get(label)
    if (tw === undefined) {
      selectFont(font)
      tw = g.measureText(label).width + 10
      widths.set(label, tw)
    }
    const th = placed.height
    const lx = sx - tw / 2
    let ly = sy + r + 5

    if (isHov) {
      // Highest priority: always reserve hovered pill box
    } else if (isKb || isFocus) {
      // Never cover a higher-priority hover/keyboard pill: flip above node if below collides
      if (placed.overlaps(lx, ly, tw)) {
        const aboveY = sy - r - th - 5
        if (!placed.overlaps(lx, aboveY, tw)) ly = aboveY
        else continue
      }
    } else if (placed.overlaps(lx, ly, tw) || obstacles?.overlaps(lx, ly, tw)) {
      const aboveY = sy - r - th - 5
      if (placed.overlaps(lx, aboveY, tw) || obstacles?.overlaps(lx, aboveY, tw)) continue
      ly = aboveY
    }
    placed.add(lx, ly, tw)
    selectFont(font)

    g.save()
    g.globalAlpha = near && !isNear ? 0.18 : 1
    if (isHov || isKb || route) {
      g.fillStyle = ink.pillBg
      g.strokeStyle = isKb ? ink.focusRing : ink.pillEdge
      g.lineWidth = isKb ? 1.5 : 0.75
      g.beginPath()
      if (typeof g.roundRect === 'function') {
        g.roundRect(lx, ly - 2, tw, th + 2, 999)
      } else {
        g.rect(lx, ly - 2, tw, th + 2)
      }
      g.fill()
      g.stroke()
      g.fillStyle = ink.labelActive
      g.fillText(label, sx, ly + 0.5)
    } else {
      if (ink.surface) {
        g.lineWidth = 3
        g.lineJoin = 'round'
        g.strokeStyle = ink.surface
        g.strokeText(label, sx, ly)
      }
      g.fillStyle = isFocus || isHub ? ink.labelActive : ink.label
      g.fillText(label, sx, ly)
    }
    g.restore()
  }
}

export interface GraphCanvasProps {
  isolated?: boolean
  initialViewport?: GraphViewport | undefined
  path?: LinkPath | undefined
  loadPreview?: LoadPreview | undefined
  view: GraphView | undefined
  focus?: string | undefined
  showArrows: boolean
  forces?: GraphForceConfig | undefined
  fitInsets: number | FitInsets
  compact?: boolean
  ariaLabel: string
  onOpenNote: (id: string, options?: { newWindow?: boolean; focusOnly?: boolean }) => void
  onSelectTag?: (tagName: string) => void
  onMissing?: ((id: string) => void) | undefined
  onZoomChange?: (zoom: number) => void
}

const GraphCanvasImpl = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(
  {
    view: snapshot,
    isolated = false,
    focus,
    showArrows,
    forces,
    fitInsets,
    loadPreview,
    initialViewport,
    path,
    compact = false,
    ariaLabel,
    onOpenNote,
    onSelectTag,
    onMissing,
    onZoomChange,
  },
  ref,
) {
  // Reads invalidate source excerpts independently of the actual drawing.
  // Memoize on immutable rows and counts so an equal refresh preserves the
  // edge raster, pointer interaction and keyboard focus without a second render.
  const { notes, edges, links, linkCount = 0, semanticCount = 0, capped = false } = snapshot ?? {}
  const view = useMemo<GraphView | undefined>(
    () =>
      notes && edges && links
        ? { notes, edges, links, linkCount, semanticCount, capped }
        : undefined,
    [notes, edges, links, linkCount, semanticCount, capped],
  )
  const pendingViewport = useRef(initialViewport)
  const peekRef = useRef<PeekHandle>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inkRef = useRef<GraphInk | null>(null)
  const cameraMode = useRef<'focus' | 'all' | 'manual'>('focus')
  const lastSize = useRef({ width: 0, height: 0 })
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 })
  const interactionRef = useRef<GraphInteraction>({ kind: 'idle', hovered: -1 })
  const physicsRef = useRef<PhysicsState>({ kind: 'settled' })
  const frameRef = useRef(0)
  const zoomTimer = useRef<number | undefined>(undefined)
  const reportZoom = useStable((zoom: number) => {
    onZoomChange?.(zoom)
  })

  // Live mutable positions for drag physics, re-seeded in useLayoutEffect whenever `view` changes.
  const posRef = useRef<{
    view: GraphView | undefined
    x: Float64Array
    y: Float64Array
    vx: Float64Array
    vy: Float64Array
  }>({
    view: undefined,
    x: new Float64Array(0),
    y: new Float64Array(0),
    vx: new Float64Array(0),
    vy: new Float64Array(0),
  })

  // Accessible keyboard-navigable note list state (roving tabIndex).
  const noteEntries = useMemo(() => {
    if (!notes) return []
    const out: { note: GraphNote; index: number }[] = []
    for (let i = 0; i < notes.length; i += 1) {
      const note = notes[i]!
      if (note.kind === 'note') out.push({ note, index: i })
    }
    return out
  }, [notes])
  const [kbId, setKbId] = useState(initialViewport?.selected)
  const [kbFocused, setKbFocused] = useState(false)
  const safeKbPos =
    noteEntries.length > 0
      ? Math.max(
          0,
          noteEntries.findIndex(({ note }) => note.id === kbId),
        )
      : -1
  const kbNodeIndex = kbFocused && safeKbPos >= 0 ? (noteEntries[safeKbPos]?.index ?? -1) : -1
  const noteBtnRefs = useRef<(HTMLButtonElement | null)[]>([])

  const untitled = t('note.untitled')

  const stopPhysics = useCallback(() => {
    const cur = physicsRef.current
    if (cur.kind === 'running') cancelAnimationFrame(cur.rafId)
    physicsRef.current = { kind: 'settled' }
  }, [])

  const buffers = useMemo(() => paintBuffers(view), [view])
  useEffect(() => () => buffers.scene.release(), [buffers])
  const through = useRef<ReadonlySet<string> | undefined>(undefined)
  const paintNow = useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    if (!view) {
      const g = el.getContext('2d')
      if (g) {
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.clearRect(0, 0, el.width, el.height)
      }
      return
    }
    if (!inkRef.current) inkRef.current = readInk(el)
    const hovered =
      interactionRef.current.kind === 'idle'
        ? interactionRef.current.hovered
        : interactionRef.current.kind === 'draggingNode'
          ? interactionRef.current.nodeIndex
          : -1
    drawGraph(
      buffers,
      el,
      view,
      posRef.current.x,
      posRef.current.y,
      cameraRef.current,
      hovered,
      kbNodeIndex,
      focus,
      showArrows,
      inkRef.current,
      untitled,
      compact,
      path,
      through.current,
      physicsRef.current.kind === 'running' ||
        (interactionRef.current.kind === 'draggingNode' && interactionRef.current.moved),
      zoomTimer.current !== undefined,
    )
  }, [buffers, view, focus, showArrows, untitled, compact, path, kbNodeIndex])

  // Physics frames paint with the latest keyboard, hover and arrow state.
  const paintLatest = useStable(paintNow)

  const redraw = useCallback(() => {
    // A live simulation already owns the next paint, including pointer changes.
    if (physicsRef.current.kind === 'running') return
    cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(paintNow)
  }, [paintNow])

  const scheduleRedraw = useStable(redraw)

  const resetInteraction = useCallback(() => {
    peekRef.current?.()
    const cur = interactionRef.current
    if (cur.kind === 'idle' && cur.hovered < 0) return
    interactionRef.current = { kind: 'idle', hovered: -1 }
    const canvas = canvasRef.current
    if (canvas) {
      canvas.dataset['pointing'] = ''
      if (cur.kind !== 'idle' && canvas.hasPointerCapture(cur.pointerId))
        canvas.releasePointerCapture(cur.pointerId)
    }
    scheduleRedraw()
  }, [scheduleRedraw])

  const wakePhysics = useCallback(
    (initialAlpha = 0.38) => {
      if (motionReduced() || !view || view.notes.length < 2) return
      const cur = physicsRef.current
      if (cur.kind === 'running') {
        cur.alpha = Math.max(cur.alpha, initialAlpha)
        return
      }
      cancelAnimationFrame(frameRef.current)
      const step = () => {
        if (document.visibilityState === 'hidden' || motionReduced()) {
          physicsRef.current = { kind: 'settled' }
          if (document.visibilityState !== 'hidden') paintLatest()
          return
        }
        const state = physicsRef.current
        if (state.kind !== 'running' || !view) return
        const pinned =
          interactionRef.current.kind === 'draggingNode' ? interactionRef.current.nodeIndex : -1
        const nextAlpha = stepGraphPhysics(
          posRef.current.x,
          posRef.current.y,
          posRef.current.vx,
          posRef.current.vy,
          view.edges,
          pinned,
          state.alpha,
          forces,
        )
        if (nextAlpha < SETTLE_ALPHA) {
          physicsRef.current = { kind: 'settled' }
          paintLatest()
          return
        }
        paintLatest()
        const rafId = requestAnimationFrame(step)
        physicsRef.current = { kind: 'running', alpha: nextAlpha, rafId }
      }
      const rafId = requestAnimationFrame(step)
      physicsRef.current = { kind: 'running', alpha: initialAlpha, rafId }
    },
    [view, forces, paintLatest],
  )

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') stopPhysics()
      else scheduleRedraw()
    }
    const reducedQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia(REDUCE_MOTION_QUERY) : null
    const onMotion = () => {
      if (motionReduced()) {
        stopPhysics()
        scheduleRedraw()
      }
    }
    window.addEventListener('blur', resetInteraction)
    document.addEventListener('visibilitychange', onVis)
    reducedQuery?.addEventListener('change', onMotion)
    return () => {
      window.removeEventListener('blur', resetInteraction)
      document.removeEventListener('visibilitychange', onVis)
      reducedQuery?.removeEventListener('change', onMotion)
      stopPhysics()
      cancelAnimationFrame(frameRef.current)
    }
  }, [stopPhysics, scheduleRedraw, resetInteraction])

  // Refresh cached CSS tokens on theme, appearance attribute, or OS appearance changes.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const refreshInk = () => {
      if (canvasRef.current) {
        buffers.widths.clear()
        inkRef.current = readInk(canvasRef.current)
        scheduleRedraw()
      }
    }
    inkRef.current = readInk(el)
    const obs = new MutationObserver(refreshInk)
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-appearance', 'style'],
    })
    const unsubscribe = subscribeAppearance(refreshInk)
    return () => {
      obs.disconnect()
      unsubscribe()
    }
  }, [buffers, scheduleRedraw])

  const fitWithMode = useCallback(
    (preferFocusNeighborhood: boolean, route?: ReadonlySet<number>) => {
      const el = canvasRef.current
      if (!el) return
      if (!view) {
        scheduleRedraw()
        return
      }
      let indices = route
      if (preferFocusNeighborhood && !compact && focus !== undefined) {
        const focusIdx = view.notes.findIndex((n) => n.id === focus)
        if (focusIdx >= 0) {
          const near = buffers.scene.near(-1, focusIdx)
          if (near?.size) indices = near
        }
      }
      cameraMode.current = route ? 'manual' : preferFocusNeighborhood ? 'focus' : 'all'
      lastSize.current = { width: el.clientWidth, height: el.clientHeight }
      cameraRef.current = fitCamera(
        view.notes,
        el.clientWidth,
        el.clientHeight,
        fitInsets,
        posRef.current,
        indices,
      )
      reportZoom(cameraRef.current.zoom)
      scheduleRedraw()
    },
    [view, buffers, fitInsets, focus, compact, reportZoom, scheduleRedraw],
  )

  const fit = useCallback(() => fitWithMode(false), [fitWithMode])

  const resize = useStable((previousInsets: number | FitInsets = fitInsets) => {
    const el = canvasRef.current
    if (!el || !el.clientWidth || !el.clientHeight) return
    const { width, height } = lastSize.current
    if (width === el.clientWidth && height === el.clientHeight && previousInsets === fitInsets)
      return scheduleRedraw()
    if (cameraMode.current !== 'manual') return fitWithMode(cameraMode.current === 'focus')
    // Keep the same world point centered in the unobscured area when the
    // window or drawer changes size after manual pan or zoom.
    const before = fitCamera([], width, height, previousInsets)
    const after = fitCamera([], el.clientWidth, el.clientHeight, fitInsets)
    const now = cameraRef.current
    cameraRef.current = {
      zoom: now.zoom,
      x: now.x + after.x - before.x,
      y: now.y + after.y - before.y,
    }
    lastSize.current = { width: el.clientWidth, height: el.clientHeight }
    scheduleRedraw()
  })

  const overview = useRef<
    | {
        positions: typeof posRef.current
        camera: Camera
        mode: typeof cameraMode.current
        size: typeof lastSize.current
        insets: number | FitInsets
      }
    | undefined
  >(undefined)
  const fitted = useRef({ focus, fitInsets })
  // Seed positions and auto-fit only when graph data, fit insets, or focus actually change — never on zoom reports.
  useLayoutEffect(() => {
    const prev = posRef.current.view
    const previousInsets = fitted.current.fitInsets
    // A library route temporarily replaces the canvas. Keep its camera
    // independent, and retain dragged positions only for the same snapshot.
    if (isolated && !overview.current && prev) {
      overview.current = {
        positions: posRef.current,
        camera: { ...cameraRef.current },
        size: lastSize.current,
        mode: cameraMode.current,
        insets: previousInsets,
      }
    } else if (!isolated && overview.current) {
      const back = overview.current
      overview.current = undefined
      if (view && view.notes === back.positions.view?.notes) {
        stopPhysics()
        posRef.current = { ...back.positions, view }
        posRef.current.vx.fill(0)
        posRef.current.vy.fill(0)
        interactionRef.current = { kind: 'idle', hovered: -1 }
        cameraMode.current = back.mode
        cameraRef.current = back.camera
        lastSize.current = back.size
        fitted.current = { focus, fitInsets }
        resize(back.insets)
        reportZoom(cameraRef.current.zoom)
        scheduleRedraw()
        return
      }
    }
    const sameFrame =
      fitted.current.focus === focus &&
      (previousInsets === fitInsets || cameraMode.current === 'manual')
    fitted.current = { focus, fitInsets }
    // Worker replies are structured clones. A palette change keeps the camera and dragged positions.
    if (
      sameFrame &&
      view &&
      prev &&
      prev.notes.length === view.notes.length &&
      view.notes.every((n, i) => {
        const old = prev.notes[i]!
        return old.id === n.id && old.x === n.x && old.y === n.y
      })
    ) {
      posRef.current.view = view
      if (previousInsets !== fitInsets) resize(previousInsets)
      return
    }
    if (posRef.current.view !== view) {
      const n = view?.notes.length ?? 0
      const x = new Float64Array(n)
      const y = new Float64Array(n)
      for (let i = 0; i < n; i += 1) {
        x[i] = view!.notes[i]!.x
        y[i] = view!.notes[i]!.y
      }
      posRef.current = {
        view,
        x,
        y,
        vx: new Float64Array(n),
        vy: new Float64Array(n),
      }
      interactionRef.current = { kind: 'idle', hovered: -1 }
    }
    stopPhysics()
    const saved = pendingViewport.current
    const el = canvasRef.current
    if (saved && view && el) {
      pendingViewport.current = undefined
      const { camera, width, height } = saved
      const restored = {
        x: camera.x + (el.clientWidth - width) / 2,
        y: camera.y + (el.clientHeight - height) / 2,
        zoom: camera.zoom,
      }
      // The note or its neighbors may have moved since the last visit. Avoid
      // returning to an empty viewport if no node is left in the saved frame.
      if (
        !el.clientWidth ||
        !el.clientHeight ||
        view.notes.some((note) => {
          const x = restored.x + note.x * restored.zoom
          const y = restored.y + note.y * restored.zoom
          return x >= 0 && x <= el.clientWidth && y >= 0 && y <= el.clientHeight
        })
      ) {
        cameraMode.current = 'manual'
        lastSize.current = { width: el.clientWidth, height: el.clientHeight }
        cameraRef.current = restored
        reportZoom(restored.zoom)
        scheduleRedraw()
        return
      }
    }
    fitWithMode(true)
  }, [
    view,
    isolated,
    focus,
    fitInsets,
    fitWithMode,
    stopPhysics,
    reportZoom,
    scheduleRedraw,
    resize,
  ])

  // Repaint when keyboard highlight or arrow visibility toggles without resetting the camera.
  useEffect(() => {
    redraw()
  }, [redraw])

  useImperativeHandle(
    ref,
    () => ({
      timeline: (next) => {
        through.current = next
        scheduleRedraw()
      },
      capture: (selected) => {
        const el = canvasRef.current
        return el && view
          ? {
              camera: { ...cameraRef.current },
              width: el.clientWidth,
              height: el.clientHeight,
              selected,
            }
          : undefined
      },
      fit,
      fitPath: (indices) => fitWithMode(false, indices),
      zoomBy: (factor: number) => {
        const el = canvasRef.current
        if (!el) return
        cameraMode.current = 'manual'
        cameraRef.current = zoomAt(
          cameraRef.current,
          factor,
          el.clientWidth / 2,
          el.clientHeight / 2,
        )
        reportZoom(cameraRef.current.zoom)
        redraw()
      },
      focusCanvas: () => canvasRef.current?.focus(),
    }),
    [fit, fitWithMode, view, reportZoom, redraw, scheduleRedraw],
  )

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const sizes = new ResizeObserver(() => resize())
    sizes.observe(el)
    const wheel = (event: WheelEvent) => {
      peekRef.current?.()
      event.preventDefault()
      cameraMode.current = 'manual'
      const box = el.getBoundingClientRect()
      const px = event.clientX - box.left
      const py = event.clientY - box.top
      if (event.ctrlKey || event.metaKey) {
        cameraRef.current = zoomAt(cameraRef.current, Math.exp(-event.deltaY / 100), px, py)
        reportZoom(cameraRef.current.zoom)
        if (buffers.scene.dense) {
          window.clearTimeout(zoomTimer.current)
          zoomTimer.current = window.setTimeout(() => {
            zoomTimer.current = undefined
            scheduleRedraw()
          }, ZOOM_SETTLE_MS)
        }
      } else {
        const now = cameraRef.current
        cameraRef.current = { ...now, x: now.x - event.deltaX, y: now.y - event.deltaY }
      }
      scheduleRedraw()
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      sizes.disconnect()
      window.clearTimeout(zoomTimer.current)
      zoomTimer.current = undefined
      el.removeEventListener('wheel', wheel)
    }
  }, [buffers, scheduleRedraw, reportZoom, resize])

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }

  const hitAt = (point: { x: number; y: number }) =>
    view
      ? noteAt(
          view.notes,
          cameraRef.current,
          point.x,
          point.y,
          5,
          posRef.current,
          buffers.baseRadii,
        )
      : -1

  const activateNode = (
    node: GraphNote,
    modifiers?: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean },
  ) => {
    if (node.kind === 'tag') {
      onSelectTag?.(node.title)
      return
    }
    if (node.kind === 'unresolved') {
      onMissing?.(node.id)
      return
    }
    onOpenNote(node.id, {
      newWindow: Boolean(modifiers?.shiftKey),
      focusOnly: Boolean(modifiers?.metaKey || modifiers?.ctrlKey),
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const el = canvasRef.current
    if (!el) return
    const now = cameraRef.current
    const middle = [el.clientWidth / 2, el.clientHeight / 2] as const
    const moves: Record<string, () => Camera> = {
      ArrowLeft: () => ({ ...now, x: now.x + PAN_STEP }),
      ArrowRight: () => ({ ...now, x: now.x - PAN_STEP }),
      ArrowUp: () => ({ ...now, y: now.y + PAN_STEP }),
      ArrowDown: () => ({ ...now, y: now.y - PAN_STEP }),
      '+': () => zoomAt(now, ZOOM_STEP, ...middle),
      '=': () => zoomAt(now, ZOOM_STEP, ...middle),
      '-': () => zoomAt(now, 1 / ZOOM_STEP, ...middle),
    }
    if (event.key === '0') {
      event.preventDefault()
      fit()
      return
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    cameraMode.current = 'manual'
    cameraRef.current = move()
    reportZoom(cameraRef.current.zoom)
    redraw()
  }

  const onNoteListFocus = useStable((event: FocusEvent<HTMLButtonElement>) => {
    const id = noteEntries[noteBtnRefs.current.indexOf(event.currentTarget)]?.note.id
    if (id === undefined) return
    setKbId(id)
    setKbFocused(true)
    peekRef.current?.(id)
  })
  const onNoteListClick = useStable((event: MouseEvent<HTMLButtonElement>) => {
    const id = noteEntries[noteBtnRefs.current.indexOf(event.currentTarget)]?.note.id
    if (id === undefined) return
    onOpenNote(
      id,
      !compact && (event.ctrlKey || event.metaKey)
        ? { focusOnly: true }
        : event.shiftKey
          ? { newWindow: true }
          : undefined,
    )
  })
  const onNoteListKeyDown = useStable((event: KeyboardEvent<HTMLButtonElement>) => {
    if (noteEntries.length === 0 || event.nativeEvent.isComposing) return
    const at = noteBtnRefs.current.indexOf(event.currentTarget)
    const id = noteEntries[at]?.note.id
    if (id === undefined) return
    if (
      !compact &&
      !event.altKey &&
      !event.shiftKey &&
      ((event.key === 'f' && !event.ctrlKey && !event.metaKey) ||
        (event.key === 'Enter' && (event.ctrlKey || event.metaKey)))
    ) {
      event.preventDefault()
      if (!event.repeat) onOpenNote(id, { focusOnly: true })
      return
    }
    let next = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = (at + 1) % noteEntries.length
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      next = (at - 1 + noteEntries.length) % noteEntries.length
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = noteEntries.length - 1
    }
    if (next < 0) return
    event.preventDefault()
    noteBtnRefs.current[next]?.focus()
  })

  // Keep the full list available to assistive technology, but don't reconcile
  // up to 1,500 rows for every keyboard step, route or arrow adjustment.
  const noteRows = useMemo(
    () =>
      noteEntries.map(({ note }, idx) => (
        <li key={note.id}>
          <button
            type="button"
            tabIndex={-1}
            ref={(el) => {
              noteBtnRefs.current[idx] = el
            }}
            aria-current={note.id === focus || undefined}
            aria-keyshortcuts={compact ? undefined : 'F Meta+Enter Control+Enter'}
            onFocus={onNoteListFocus}
            onKeyDown={onNoteListKeyDown}
            onClick={onNoteListClick}
          >
            {note.title || untitled}
          </button>
        </li>
      )),
    [noteEntries, focus, compact, untitled, onNoteListFocus, onNoteListKeyDown, onNoteListClick],
  )
  const listLabel = t('graph.notes')
  const noteList = useMemo(
    () =>
      noteRows.length > 0 ? (
        <ul
          className="graph-a11y-list"
          aria-label={listLabel}
          data-focused={kbFocused || undefined}
          onBlur={(event) => {
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            ) {
              setKbFocused(false)
              peekRef.current?.()
            }
          }}
        >
          {noteRows}
        </ul>
      ) : null,
    [noteRows, listLabel, kbFocused],
  )
  useLayoutEffect(() => {
    if (!noteList) return
    const button = noteBtnRefs.current[safeKbPos]
    const row = button?.parentElement
    if (!row || !button) return
    row.setAttribute('data-active', 'true')
    button.tabIndex = 0
    return () => {
      row.removeAttribute('data-active')
      button.tabIndex = -1
    }
  }, [safeKbPos, noteList])

  return (
    <>
      {view && loadPreview && <GraphPeek view={view} load={loadPreview} ref={peekRef} />}
      <canvas
        ref={canvasRef}
        className="graph-canvas"
        tabIndex={0}
        role="img"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        onBlur={resetInteraction}
        onLostPointerCapture={(event) => {
          const cur = interactionRef.current
          if (cur.kind !== 'idle' && cur.pointerId !== event.pointerId) return
          resetInteraction()
        }}
        onPointerDown={(event) => {
          peekRef.current?.()
          if (event.button !== 0 || !view) return
          if (interactionRef.current.kind !== 'idle') return
          const at = pointAt(event)
          canvasRef.current?.setPointerCapture(event.pointerId)
          const hit = hitAt(at)
          if (hit >= 0) {
            interactionRef.current = {
              kind: 'draggingNode',
              pointerId: event.pointerId,
              nodeIndex: hit,
              startX: at.x,
              startY: at.y,
              moved: false,
            }
          } else {
            interactionRef.current = {
              kind: 'panning',
              pointerId: event.pointerId,
              startX: at.x,
              startY: at.y,
              startCamera: cameraRef.current,
              moved: false,
            }
          }
        }}
        onPointerMove={(event) => {
          if (!view) return
          const at = pointAt(event)
          const cur = interactionRef.current
          if (cur.kind === 'draggingNode') {
            if (event.pointerId !== cur.pointerId) return
            const dx = at.x - cur.startX
            const dy = at.y - cur.startY
            if (!cur.moved && Math.hypot(dx, dy) > CLICK_SLOP) {
              cur.moved = true
            }
            if (cur.moved) {
              const world = toWorld(cameraRef.current, at.x, at.y)
              posRef.current.x[cur.nodeIndex] = world.x
              posRef.current.y[cur.nodeIndex] = world.y
              posRef.current.vx[cur.nodeIndex] = 0
              posRef.current.vy[cur.nodeIndex] = 0
              wakePhysics(0.35)
              redraw()
            }
            return
          }
          if (cur.kind === 'panning') {
            if (event.pointerId !== cur.pointerId) return
            const dx = at.x - cur.startX
            const dy = at.y - cur.startY
            if (Math.hypot(dx, dy) > CLICK_SLOP) cur.moved = true
            if (cur.moved) {
              cameraMode.current = 'manual'
              cameraRef.current = {
                ...cur.startCamera,
                x: cur.startCamera.x + dx,
                y: cur.startCamera.y + dy,
              }
              redraw()
            }
            return
          }
          const under = hitAt(at)
          if (under === cur.hovered) return
          interactionRef.current = { kind: 'idle', hovered: under }
          const over = view.notes[under]
          peekRef.current?.(over?.kind === 'note' ? over.id : undefined)
          canvasRef.current!.dataset['pointing'] = under >= 0 ? 'note' : ''
          redraw()
        }}
        onPointerUp={(event) => {
          const cur = interactionRef.current
          if (cur.kind !== 'idle' && event.pointerId !== cur.pointerId) return
          interactionRef.current = { kind: 'idle', hovered: -1 }
          if (!view) return
          if (cur.kind === 'draggingNode' && !cur.moved) {
            const node = view.notes[cur.nodeIndex]
            if (node) activateNode(node, event)
          }
          redraw()
        }}
        onPointerCancel={(event) => {
          const cur = interactionRef.current
          if (cur.kind !== 'idle' && event.pointerId !== cur.pointerId) return
          resetInteraction()
        }}
        onPointerLeave={() => {
          if (interactionRef.current.kind !== 'idle' || interactionRef.current.hovered < 0) return
          resetInteraction()
        }}
      />
      {noteList}
    </>
  )
})

// A zoom readout or draft filter update should not reconcile the entire accessible note list.
export const GraphCanvas = memo(GraphCanvasImpl)
