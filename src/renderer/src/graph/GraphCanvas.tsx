import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from 'react'
import { clamp } from '../../../core/clamp'
import {
  stepGraphPhysics,
  type GraphColorKey,
  type GraphForceConfig,
  type GraphNote,
  type GraphView,
} from '../../../core/graph'
import { t } from '../i18n'
import { motionReduced } from '../motionPreference'
import {
  curveControl,
  dotRadius,
  FEW_NOTES,
  fitCamera,
  LABEL_ZOOM,
  neighbourhood,
  noteAt,
  toScreen,
  toWorld,
  zoomAt,
  type Camera,
  type FitInsets,
} from './view'

export interface GraphCanvasHandle {
  fit: () => void
  zoomBy: (factor: number) => void
  focusCanvas: () => void
}

type InteractionState =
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

const CLICK_SLOP = 4
const ZOOM_STEP = 1.25
const PAN_STEP = 60
const SETTLE_ALPHA = 0.004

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
  const css = getComputedStyle(el)
  const tok = (name: string, fallback = '') => css.getPropertyValue(name).trim() || fallback
  const caption = tok('--font-size-caption', '11px')
  const family = css.fontFamily
  return {
    surface: tok('--color-surface-editor'),
    edge: tok('--color-graph-edge', tok('--color-line-control')),
    edgeActive: tok('--color-graph-edge-active', tok('--color-accent-fill')),
    edgeSemantic: tok('--color-graph-edge-semantic', tok('--color-editor-caret')),
    edgeSemanticActive: tok('--color-graph-edge-semantic-active', tok('--color-editor-caret')),
    node: tok('--color-graph-node', tok('--color-text-tertiary')),
    nodeHub: tok('--color-graph-node-hub', tok('--color-text-primary')),
    nodeOrphan: tok('--color-graph-node-orphan', tok('--color-text-tertiary')),
    nodeTag: tok('--color-graph-node-tag', tok('--color-syntax-heading')),
    nodeUnresolved: tok('--color-graph-node-unresolved', tok('--color-text-tertiary')),
    focus: tok('--color-accent-fill'),
    label: tok('--color-text-secondary'),
    labelActive: tok('--color-text-primary'),
    pillBg: tok('--color-graph-pill-bg', tok('--color-surface-editor')),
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
    return color.slice('custom:'.length)
  }
  return ink.node
}

function drawArrowhead(
  g: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  angle: number,
  size: number,
) {
  g.beginPath()
  g.moveTo(tipX, tipY)
  g.lineTo(tipX - Math.cos(angle - 0.42) * size, tipY - Math.sin(angle - 0.42) * size)
  g.lineTo(tipX - Math.cos(angle + 0.42) * size, tipY - Math.sin(angle + 0.42) * size)
  g.closePath()
  g.fill()
}

function drawGraph(
  canvas: HTMLCanvasElement,
  view: GraphView,
  xs: Float64Array,
  ys: Float64Array,
  camera: Camera,
  hovered: number,
  focus: string | undefined,
  showArrows: boolean,
  ink: GraphInk,
  untitled: string,
  compact: boolean,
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

  const { notes, edges } = view
  const count = notes.length
  if (count === 0) return

  const near = hovered >= 0 ? neighbourhood(edges, hovered) : undefined
  const most = notes.reduce((m, n) => Math.max(m, n.links), 0)
  const zScale = clamp(camera.zoom, 0.72, 1.15)
  const screenX = new Float64Array(count)
  const screenY = new Float64Array(count)
  const radii = new Float64Array(count)
  const styles: string[] = new Array(count)
  for (let i = 0; i < count; i += 1) {
    const note = notes[i]!
    const pt = toScreen(camera, { x: xs[i]!, y: ys[i]! })
    screenX[i] = pt.x
    screenY[i] = pt.y
    radii[i] = dotRadius(note, most) * zScale
    styles[i] = note.id === focus || i === hovered ? ink.focus : resolveColorStyle(note.color, ink)
  }

  // 1. Curved organic edges
  const margin = 40
  for (const edge of edges) {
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
    const active = hovered >= 0 && (a === hovered || b === hovered)
    const bend = edge.kind === 'semantic' ? 0.14 : edge.kind === 'tag' ? 0.04 : 0.075
    const cp = curveControl({ x: ax, y: ay }, { x: bx, y: by }, bend)

    g.save()
    g.beginPath()
    if (edge.kind === 'semantic') g.setLineDash([2.5, 4])
    g.lineCap = 'round'
    if (active) {
      if (edge.kind === 'semantic') {
        g.strokeStyle = ink.edgeSemanticActive
      } else {
        const grad = g.createLinearGradient(ax, ay, bx, by)
        grad.addColorStop(0, styles[a]!)
        grad.addColorStop(1, styles[b]!)
        g.strokeStyle = grad
      }
      g.lineWidth = edge.kind === 'semantic' ? 1.45 : 1.5
      g.globalAlpha = 0.92
    } else {
      g.strokeStyle = edge.kind === 'semantic' ? ink.edgeSemantic : ink.edge
      g.lineWidth = edge.kind === 'tag' ? 0.8 : 0.95
      g.globalAlpha = near ? 0.16 : 1
    }
    g.moveTo(ax, ay)
    g.quadraticCurveTo(cp.x, cp.y, bx, by)
    g.stroke()

    if (showArrows && edge.kind === 'link') {
      g.setLineDash([])
      g.fillStyle = active ? ink.edgeActive : ink.edge
      const arrowSize = active ? 4.8 : 3.6
      const drawEnd = (fromX: number, fromY: number, toX: number, toY: number, targetR: number) => {
        const tVal = 0.96
        const tx = 2 * (1 - tVal) * (cp.x - fromX) + 2 * tVal * (toX - cp.x)
        const ty = 2 * (1 - tVal) * (cp.y - fromY) + 2 * tVal * (toY - cp.y)
        const ang = Math.atan2(ty, tx)
        const pad = targetR + 4
        drawArrowhead(g, toX - Math.cos(ang) * pad, toY - Math.sin(ang) * pad, ang, arrowSize)
      }
      drawEnd(ax, ay, bx, by, radii[b]!)
      if (edge.bidirectional) drawEnd(bx, by, ax, ay, radii[a]!)
    }
    g.restore()
  }

  // 2. Nodes (knock-out halo, hub orbit rings, hollow orphan rings, tag diamonds, unresolved rings)
  for (let i = 0; i < count; i += 1) {
    const sx = screenX[i]!
    const sy = screenY[i]!
    const r = radii[i]!
    if (sx < -24 || sy < -24 || sx > width + 24 || sy > height + 24) continue
    const note = notes[i]!
    const dim = near !== undefined && !near.has(i)
    const isHov = i === hovered
    const isFocus = note.id === focus
    const isHub = note.kind === 'note' && note.links >= 4
    const col = styles[i]!

    g.save()
    g.globalAlpha = dim ? 0.18 : 1

    if (isHov || isFocus) {
      g.save()
      g.globalAlpha = (dim ? 0.18 : 1) * 0.16
      g.fillStyle = col
      g.beginPath()
      g.arc(sx, sy, r + 6, 0, Math.PI * 2)
      g.fill()
      g.restore()
    }

    if (note.kind !== 'tag' && ink.surface) {
      g.beginPath()
      g.arc(sx, sy, r + 1.8, 0, Math.PI * 2)
      g.fillStyle = ink.surface
      g.fill()
    }

    if (note.kind === 'tag') {
      g.translate(sx, sy)
      g.rotate(Math.PI / 4)
      g.save()
      g.globalAlpha = (dim ? 0.18 : 1) * 0.2
      g.fillStyle = col
      g.fillRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6)
      g.restore()
      g.strokeStyle = col
      g.lineWidth = 1.25
      g.strokeRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6)
    } else if (note.kind === 'unresolved') {
      g.beginPath()
      g.setLineDash([2.5, 2.5])
      g.arc(sx, sy, r, 0, Math.PI * 2)
      g.strokeStyle = col
      g.lineWidth = 1.2
      g.stroke()
    } else if (note.isOrphan && !isFocus) {
      g.save()
      g.globalAlpha = (dim ? 0.18 : 1) * 0.16
      g.fillStyle = col
      g.beginPath()
      g.arc(sx, sy, r, 0, Math.PI * 2)
      g.fill()
      g.restore()
      g.beginPath()
      g.arc(sx, sy, r, 0, Math.PI * 2)
      g.strokeStyle = col
      g.lineWidth = 1.25
      g.stroke()
    } else {
      g.beginPath()
      g.arc(sx, sy, r, 0, Math.PI * 2)
      g.fillStyle = col
      g.fill()
      if (isHub || isHov || isFocus) {
        g.save()
        g.globalAlpha = (dim ? 0.18 : 1) * (isHov || isFocus ? 0.55 : 0.3)
        g.beginPath()
        g.arc(sx, sy, r + 2.8, 0, Math.PI * 2)
        g.strokeStyle = col
        g.lineWidth = isHov || isFocus ? 1.2 : 0.9
        g.stroke()
        g.restore()
      }
    }
    g.restore()
  }

  // 3. Labels with canvas-matched scrim halo + priority-ordered AABB collision avoidance
  const everyLabel = camera.zoom >= LABEL_ZOOM || count <= (compact ? 14 : FEW_NOTES)
  const order = notes
    .map((_, i) => i)
    .sort((a, b) => {
      if (a === hovered) return -1
      if (b === hovered) return 1
      const af = notes[a]!.id === focus
      const bf = notes[b]!.id === focus
      if (af !== bf) return af ? -1 : 1
      const an = near?.has(a) ?? false
      const bn = near?.has(b) ?? false
      if (an !== bn) return an ? -1 : 1
      return notes[b]!.links - notes[a]!.links
    })

  const placed: { x1: number; y1: number; x2: number; y2: number }[] = []
  g.textAlign = 'center'
  g.textBaseline = 'top'

  for (const i of order) {
    const note = notes[i]!
    const isHov = i === hovered
    const isFocus = note.id === focus
    const isNear = near?.has(i) ?? false
    const isHub = note.links >= 4 || note.kind === 'tag'
    const shown = everyLabel || isHov || isFocus || isNear || (!compact && isHub)
    if (!shown) continue
    const sx = screenX[i]!
    const sy = screenY[i]!
    if (sx < -120 || sy < -24 || sx > width + 120 || sy > height + 24) continue
    const label = note.title || untitled
    const r = radii[i]!
    g.font = isHov || isFocus ? ink.fontSemibold : isHub ? ink.fontMedium : ink.font
    const tw = g.measureText(label).width + 10
    const th = 15
    const lx = sx - tw / 2
    const ly = sy + r + 5
    if (!isHov && !isFocus) {
      const collides = placed.some(
        (box) => lx < box.x2 && lx + tw > box.x1 && ly < box.y2 && ly + th > box.y1,
      )
      if (collides) continue
    }
    placed.push({ x1: lx, y1: ly, x2: lx + tw, y2: ly + th })

    g.save()
    g.globalAlpha = near && !isNear ? 0.18 : 1
    if (isHov) {
      g.fillStyle = ink.pillBg
      g.strokeStyle = ink.pillEdge
      g.lineWidth = 0.75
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
  view: GraphView | undefined
  focus?: string | undefined
  showArrows: boolean
  forces?: GraphForceConfig | undefined
  fitInsets: number | FitInsets
  ariaLabel: string
  compact?: boolean | undefined
  onOpenNote: (id: string, options?: { newWindow?: boolean; focusOnly?: boolean }) => void
  onSelectTag?: ((tagName: string) => void) | undefined
  onZoomChange?: ((zoom: number) => void) | undefined
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(
  {
    view,
    focus,
    showArrows,
    forces,
    fitInsets,
    ariaLabel,
    compact = false,
    onOpenNote,
    onSelectTag,
    onZoomChange,
  },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cameraRef = useRef<Camera>({ zoom: 1, x: 0, y: 0 })
  const interactionRef = useRef<InteractionState>({ kind: 'idle', hovered: -1 })
  const physicsRef = useRef<PhysicsState>({ kind: 'settled' })
  const inkRef = useRef<GraphInk | null>(null)
  const posRef = useRef<{
    x: Float64Array
    y: Float64Array
    vx: Float64Array
    vy: Float64Array
  }>({
    x: new Float64Array(0),
    y: new Float64Array(0),
    vx: new Float64Array(0),
    vy: new Float64Array(0),
  })
  const frameRef = useRef(0)
  const untitled = t('note.untitled')

  // Keep mutable positions synced whenever a new GraphView arrives.
  useLayoutEffect(() => {
    const count = view?.notes.length ?? 0
    const x = new Float64Array(count)
    const y = new Float64Array(count)
    for (let i = 0; i < count; i += 1) {
      x[i] = view!.notes[i]!.x
      y[i] = view!.notes[i]!.y
    }
    posRef.current = { x, y, vx: new Float64Array(count), vy: new Float64Array(count) }
    interactionRef.current = { kind: 'idle', hovered: -1 }
  }, [view])

  const stopPhysics = useCallback(() => {
    const cur = physicsRef.current
    if (cur.kind === 'running') cancelAnimationFrame(cur.rafId)
    physicsRef.current = { kind: 'settled' }
  }, [])

  const paintNow = useCallback(() => {
    const el = canvasRef.current
    if (!el || !view) return
    if (!inkRef.current) inkRef.current = readInk(el)
    const hovered =
      interactionRef.current.kind === 'idle'
        ? interactionRef.current.hovered
        : interactionRef.current.kind === 'draggingNode'
          ? interactionRef.current.nodeIndex
          : -1
    drawGraph(
      el,
      view,
      posRef.current.x,
      posRef.current.y,
      cameraRef.current,
      hovered,
      focus,
      showArrows,
      inkRef.current,
      untitled,
      compact,
    )
  }, [view, focus, showArrows, untitled, compact])

  const redraw = useCallback(() => {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(paintNow)
  }, [paintNow])

  const wakePhysics = useCallback(
    (initialAlpha = 0.45) => {
      if (motionReduced() || !view || view.notes.length < 2) return
      const cur = physicsRef.current
      if (cur.kind === 'running') {
        cur.alpha = Math.max(cur.alpha, initialAlpha)
        return
      }
      const step = () => {
        if (document.visibilityState === 'hidden') {
          physicsRef.current = { kind: 'settled' }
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
        paintNow()
        if (nextAlpha < SETTLE_ALPHA && pinned < 0) {
          physicsRef.current = { kind: 'settled' }
          return
        }
        const rafId = requestAnimationFrame(step)
        physicsRef.current = { kind: 'running', alpha: nextAlpha, rafId }
      }
      const rafId = requestAnimationFrame(step)
      physicsRef.current = { kind: 'running', alpha: initialAlpha, rafId }
    },
    [view, forces, paintNow],
  )

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') stopPhysics()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      stopPhysics()
      cancelAnimationFrame(frameRef.current)
    }
  }, [stopPhysics])

  // Refresh cached CSS tokens when theme or appearance attributes change.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    inkRef.current = readInk(el)
    const obs = new MutationObserver(() => {
      if (canvasRef.current) {
        inkRef.current = readInk(canvasRef.current)
        redraw()
      }
    })
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-appearance', 'style'],
    })
    return () => obs.disconnect()
  }, [redraw])

  const fit = useCallback(() => {
    const el = canvasRef.current
    if (!el || !view) return
    const pts = view.notes.map((_, i) => ({
      x: posRef.current.x[i]!,
      y: posRef.current.y[i]!,
    }))
    cameraRef.current = fitCamera(pts, el.clientWidth, el.clientHeight, fitInsets)
    onZoomChange?.(cameraRef.current.zoom)
    redraw()
  }, [view, fitInsets, onZoomChange, redraw])

  useLayoutEffect(() => {
    stopPhysics()
    fit()
  }, [fit, stopPhysics])

  useImperativeHandle(
    ref,
    () => ({
      fit,
      zoomBy: (factor: number) => {
        const el = canvasRef.current
        if (!el) return
        cameraRef.current = zoomAt(
          cameraRef.current,
          factor,
          el.clientWidth / 2,
          el.clientHeight / 2,
        )
        onZoomChange?.(cameraRef.current.zoom)
        redraw()
      },
      focusCanvas: () => canvasRef.current?.focus(),
    }),
    [fit, onZoomChange, redraw],
  )

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const sizes = new ResizeObserver(redraw)
    sizes.observe(el)
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const box = el.getBoundingClientRect()
      const px = event.clientX - box.left
      const py = event.clientY - box.top
      if (event.ctrlKey || event.metaKey) {
        cameraRef.current = zoomAt(cameraRef.current, Math.exp(-event.deltaY / 100), px, py)
        onZoomChange?.(cameraRef.current.zoom)
      } else {
        const now = cameraRef.current
        cameraRef.current = { ...now, x: now.x - event.deltaX, y: now.y - event.deltaY }
      }
      redraw()
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      sizes.disconnect()
      el.removeEventListener('wheel', wheel)
    }
  }, [redraw, onZoomChange])

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }

  const currentNodesForHit = (): Pick<GraphNote, 'x' | 'y' | 'links' | 'kind' | 'isOrphan'>[] => {
    if (!view) return []
    return view.notes.map((n, i) => ({
      x: posRef.current.x[i]!,
      y: posRef.current.y[i]!,
      links: n.links,
      kind: n.kind,
      isOrphan: n.isOrphan,
    }))
  }

  const activateNode = (
    node: GraphNote,
    modifiers?: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean },
  ) => {
    if (node.kind === 'tag') {
      onSelectTag?.(node.title)
      return
    }
    if (node.kind !== 'note') return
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
    cameraRef.current = move()
    onZoomChange?.(cameraRef.current.zoom)
    redraw()
  }

  return (
    <>
      <canvas
        ref={canvasRef}
        className="graph-canvas"
        tabIndex={0}
        role="img"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (event.button !== 0 || !view) return
          const at = pointAt(event)
          canvasRef.current?.setPointerCapture(event.pointerId)
          const hit = noteAt(currentNodesForHit(), cameraRef.current, at.x, at.y)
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
            const dx = at.x - cur.startX
            const dy = at.y - cur.startY
            if (!cur.moved && Math.hypot(dx, dy) > CLICK_SLOP) {
              cur.moved = true
              wakePhysics(0.45)
            }
            if (cur.moved) {
              const world = toWorld(cameraRef.current, at.x, at.y)
              posRef.current.x[cur.nodeIndex] = world.x
              posRef.current.y[cur.nodeIndex] = world.y
              posRef.current.vx[cur.nodeIndex] = 0
              posRef.current.vy[cur.nodeIndex] = 0
              redraw()
            }
            return
          }
          if (cur.kind === 'panning') {
            const dx = at.x - cur.startX
            const dy = at.y - cur.startY
            if (Math.hypot(dx, dy) > CLICK_SLOP) cur.moved = true
            if (cur.moved) {
              cameraRef.current = {
                ...cur.startCamera,
                x: cur.startCamera.x + dx,
                y: cur.startCamera.y + dy,
              }
              redraw()
            }
            return
          }
          const under = noteAt(currentNodesForHit(), cameraRef.current, at.x, at.y)
          if (under === cur.hovered) return
          interactionRef.current = { kind: 'idle', hovered: under }
          canvasRef.current!.dataset['pointing'] = under >= 0 ? 'note' : ''
          redraw()
        }}
        onPointerUp={(event) => {
          const cur = interactionRef.current
          interactionRef.current = { kind: 'idle', hovered: -1 }
          if (!view) return
          if (cur.kind === 'draggingNode' && !cur.moved) {
            const node = view.notes[cur.nodeIndex]
            if (node) activateNode(node, event)
          }
          redraw()
        }}
        onPointerCancel={() => {
          interactionRef.current = { kind: 'idle', hovered: -1 }
          redraw()
        }}
        onPointerLeave={() => {
          if (interactionRef.current.kind !== 'idle' || interactionRef.current.hovered < 0) return
          interactionRef.current = { kind: 'idle', hovered: -1 }
          if (canvasRef.current) canvasRef.current.dataset['pointing'] = ''
          redraw()
        }}
      />
      {view ? (
        <ul className="visually-hidden" aria-label={t('graph.notes')}>
          {view.notes
            .filter((n) => n.kind === 'note')
            .map((note) => (
              <li key={note.id}>
                <button type="button" tabIndex={-1} onClick={() => onOpenNote(note.id)}>
                  {note.title || untitled}
                </button>
              </li>
            ))}
        </ul>
      ) : null}
    </>
  )
})
