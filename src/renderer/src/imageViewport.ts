import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { clamp } from '../../core/clamp'
import { isImeKey } from './ime'
import { resizeFrom } from './resizeMotion'

type Preset = 'fit' | 'actual'
export interface ZoomStatus {
  mode: Preset | 'custom'
  percent: number
  actualLimited: boolean
  canZoomIn: boolean
  canZoomOut: boolean
}

interface Point {
  x: number
  y: number
}

interface Size {
  width: number
  height: number
}

// Limit the extent of a zoomed sheet while preserving native size for raster images.
const MAX_EDGE = 65_536
const STEP = Math.SQRT2
const PAN_STEP = 48

function drawingSize(host: HTMLElement, fallback: Size): Size {
  const box = host
    .querySelector('svg')
    ?.getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  if (!box || box.length !== 4 || !box.every(Number.isFinite)) return fallback
  const width = box[2]!,
    height = box[3]!
  if (width < 1 || height < 1) return fallback
  return { width, height }
}

// A smaller image is centred by auto margins. Above the fit scale the same
// point in the image must stay under the pointer, even across that boundary.
function anchored(
  scroll: number,
  before: number,
  after: number,
  oldView: number,
  newView: number,
  pointer?: number,
) {
  if (after <= newView) return 0
  const from = pointer ?? oldView / 2
  const to = pointer ?? newView / 2
  const fraction = clamp((scroll + from - Math.max(0, (oldView - before) / 2)) / before, 0, 1)
  return clamp(fraction * after - to, 0, after - newView)
}

// WebKit can skip buttons altogether under the default macOS keyboard setting.
function cycleTab(dialog: HTMLElement, backwards: boolean) {
  const stops = Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled, [tabindex="-1"]), [tabindex="0"]:not(:disabled)',
    ),
  )
  const at = stops.findIndex((el) => el === document.activeElement)
  const start = backwards ? stops.length - 1 : 0
  stops[at < 0 ? start : (at + (backwards ? -1 : 1) + stops.length) % stops.length]?.focus()
}

/** Keep pointer movement and scrolling entirely outside React. Only the controls need zoom updates. */
export function mountImageViewport(
  stage: HTMLElement,
  target: HTMLElement,
  changed: (status: ZoomStatus) => void,
) {
  const image = target instanceof HTMLImageElement ? target : null
  const abort = new AbortController()
  const { signal } = abort
  let native: Size
  let view: Size
  let size: Size | undefined
  let padding: Point
  let zoom = 1
  let mode: ZoomStatus['mode'] = 'fit'
  let status: ZoomStatus | undefined
  let fit = 1,
    min = 1,
    max = 1
  let request: number | undefined
  let pending: number | undefined
  let point: Point | undefined
  const clear = () => {
    if (request !== undefined) cancelAnimationFrame(request)
    pending = request = undefined
  }

  function draw(next: Preset | number, at?: Point, previous = view, animate = false) {
    clear()
    const before = mode
    mode = typeof next === 'number' ? 'custom' : next
    if (!native) return
    const detail = Math.min(1, max)
    const scale =
      typeof next === 'number' ? clamp(next, min, max) : next === 'actual' ? detail : fit
    if (mode === 'custom') mode = scale === fit ? 'fit' : scale === detail ? 'actual' : 'custom'
    if (size && scale === zoom && mode === before && previous === view) return
    const after = { width: native.width * scale, height: native.height * scale }
    const old =
      animate && image && size && scale !== zoom ? image.getBoundingClientRect() : undefined
    const x = anchored(
      stage.scrollLeft,
      size?.width ?? after.width,
      after.width,
      previous.width,
      view.width,
      at?.x,
    )
    const y = anchored(
      stage.scrollTop,
      size?.height ?? after.height,
      after.height,
      previous.height,
      view.height,
      at?.y,
    )
    size = after
    zoom = scale
    target.style.width = after.width + 'px'
    target.style.height = after.height + 'px'
    stage.scrollLeft = x
    stage.scrollTop = y
    stage.dataset['pan'] = String(
      after.width > view.width + 0.5 || after.height > view.height + 0.5,
    )
    if (old) resizeFrom(target, old)
    const percent = zoom < 0.1 ? Number((zoom * 100).toPrecision(2)) : Math.round(zoom * 100)
    const canZoomIn = zoom < max
    const canZoomOut = zoom > min
    const actualLimited = max < 1
    if (
      status?.mode === mode &&
      status.percent === percent &&
      status.canZoomIn === canZoomIn &&
      status.canZoomOut === canZoomOut &&
      status.actualLimited === actualLimited
    )
      return
    status = { mode, percent, canZoomIn, canZoomOut, actualLimited }
    changed(status)
  }

  function measure() {
    const style = getComputedStyle(stage)
    const x = parseFloat(style.paddingLeft) || 0,
      y = parseFloat(style.paddingTop) || 0
    const width = stage.clientWidth - x * 2,
      height = stage.clientHeight - y * 2
    if (!(width > 0 && height > 0)) return
    const next = image
      ? { width: image.naturalWidth, height: image.naturalHeight }
      : drawingSize(target, { width, height })
    if (!(next.width > 0 && next.height > 0)) return
    if (
      view?.width === width &&
      view.height === height &&
      native.width === next.width &&
      native.height === next.height
    )
      return
    const previous = view
    padding = { x, y }
    native = next
    view = { width, height }
    fit = Math.min(width / native.width, height / native.height, image ? 1 : Infinity)
    min = Math.min(1, fit)
    const full = Math.max(1, fit)
    const limit = MAX_EDGE / Math.max(native.width, native.height)
    // A very large SVG can have a viewBox much larger than any practical
    // display. Keep its true ratio and project it into a bounded viewport.
    const floor = image ? full : fit
    max = clamp(full * 8, floor, Math.max(floor, limit))
    draw(mode === 'custom' ? zoom : mode, undefined, previous)
  }
  const observer = new ResizeObserver(measure)
  observer.observe(stage)
  image?.addEventListener('load', measure, { signal })
  measure()

  const select = (preset: Preset) => draw(preset, undefined, view, true)
  const zoomBy = (factor: number) => {
    if (size && Number.isFinite(factor) && factor > 0) draw(zoom * factor)
  }
  const pan = (x: number, y: number) => {
    if (!size) return
    stage.scrollLeft = clamp(x, 0, Math.max(0, size.width - view.width))
    stage.scrollTop = clamp(y, 0, Math.max(0, size.height - view.height))
  }
  const local = (event: { clientX?: number; clientY?: number }) => {
    const bounds = stage.getBoundingClientRect()
    return {
      x: event.clientX === undefined ? view.width / 2 : event.clientX - bounds.left - padding.x,
      y: event.clientY === undefined ? view.height / 2 : event.clientY - bounds.top - padding.y,
    }
  }
  function schedule(level: number, at: Point) {
    if (!Number.isFinite(level) || level <= 0) return
    pending = clamp(level, min, max)
    point = at
    request ??= requestAnimationFrame(() => draw(pending!, point))
  }
  let pinching: number | undefined
  stage.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      if (!size || pinching !== undefined) return
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.height : 1
      schedule(
        (pending ?? zoom) * Math.exp(clamp((-event.deltaY * unit) / 160, -1, 1)),
        local(event),
      )
    },
    { signal, passive: false },
  )
  // WebKit reports a scale relative to the start of the pinch.
  const gesture = (event: Event) => {
    event.preventDefault()
    if (event.type === 'gesturestart') pinching = pending ?? zoom
    else if (event.type === 'gestureend') pinching = undefined
    else if (size && pinching !== undefined) {
      const pinch = event as Event & { clientX?: number; clientY?: number }
      if ('scale' in pinch && typeof pinch.scale === 'number')
        schedule(pinching * pinch.scale, local(pinch))
    }
  }
  for (const type of ['gesturestart', 'gesturechange', 'gestureend'])
    stage.addEventListener(type, gesture, { signal, passive: false })

  let drag: { id: number; x: number; y: number; left: number; top: number } | undefined
  let moved = false
  stage.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !event.isPrimary) return
      moved = false
      if (stage.dataset['pan'] !== 'true') return
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left: stage.scrollLeft,
        top: stage.scrollTop,
      }
      if (event.target instanceof Element) event.target.setPointerCapture?.(event.pointerId)
    },
    { signal },
  )
  stage.addEventListener(
    'pointermove',
    (event) => {
      if (drag?.id !== event.pointerId) return
      const dx = event.clientX - drag.x,
        dy = event.clientY - drag.y
      if (!moved) {
        if (Math.hypot(dx, dy) < 3) return
        moved = true
        stage.dataset['dragging'] = ''
      }
      pan(drag.left - dx, drag.top - dy)
    },
    { signal },
  )
  const stop = (event: PointerEvent) => {
    if (event.pointerId !== drag?.id) return
    drag = undefined
    delete stage.dataset['dragging']
  }
  stage.addEventListener('pointerup', stop, { signal })
  stage.addEventListener('pointercancel', stop, { signal })
  stage.addEventListener('lostpointercapture', stop, { signal })
  image?.addEventListener(
    'click',
    (event) => {
      if (moved && event.detail) return
      const next = mode === 'fit' ? 'actual' : 'fit'
      draw(next, event.detail && size ? local(event) : undefined, view, true)
    },
    { signal },
  )

  const dialog = stage.closest('dialog')
  dialog?.addEventListener(
    'keydown',
    (event) => {
      if (
        isImeKey(event) ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return
      const x = stage.scrollLeft,
        y = stage.scrollTop
      const key = event.key
      if (key === 'Tab') cycleTab(dialog, event.shiftKey)
      else if (key === '+' || key === '=') zoomBy(STEP)
      else if (key === '-') zoomBy(1 / STEP)
      else if (key === '0') select('fit')
      else if (key === '1') select('actual')
      else if (key === 'Home') pan(0, 0)
      else if (key === 'End') pan(Infinity, Infinity)
      else if (key === 'ArrowLeft') pan(x - PAN_STEP, y)
      else if (key === 'ArrowRight') pan(x + PAN_STEP, y)
      else if (key === 'ArrowDown') pan(x, y + PAN_STEP)
      else if (key === 'ArrowUp') pan(x, y - PAN_STEP)
      else if (key === 'PageUp') pan(x, y - stage.clientHeight * 0.9)
      else if (key === 'PageDown') pan(x, y + stage.clientHeight * 0.9)
      else return
      event.preventDefault()
    },
    { signal },
  )

  return {
    select,
    zoomBy,
    dispose() {
      clear()
      observer.disconnect()
      abort.abort()
    },
  }
}

export function useImageViewport(
  stage: RefObject<HTMLElement | null>,
  target: RefObject<HTMLElement | null>,
  source: string | object,
) {
  const viewport = useRef<ReturnType<typeof mountImageViewport>>(undefined)
  const [status, setStatus] = useState<ZoomStatus>({
    mode: 'fit',
    percent: 100,
    actualLimited: false,
    canZoomIn: true,
    canZoomOut: false,
  })
  useLayoutEffect(() => {
    if (!source || !stage.current || !target.current) return
    const view = mountImageViewport(stage.current, target.current, setStatus)
    viewport.current = view
    return () => {
      view.dispose()
      viewport.current = undefined
    }
  }, [stage, target, source])
  return {
    ...status,
    select: (preset: Preset) => viewport.current?.select(preset),
    zoomBy: (factor: number) => viewport.current?.zoomBy(factor),
  }
}
