// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mountImageViewport, type ZoomStatus } from './imageViewport'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function setup(svg?: string) {
  const dialog = document.createElement('dialog')
  const stage = document.createElement('div')
  const image = document.createElement('img')
  const host = document.createElement('div')
  if (svg) host.innerHTML = svg
  const target = svg ? host : image
  document.body.append(dialog)
  dialog.append(stage)
  stage.append(target)
  dialog.showModal()
  let width = 500,
    height = 400
  let naturalWidth = 2000,
    naturalHeight = 1000
  vi.spyOn(stage, 'clientWidth', 'get').mockImplementation(() => width)
  vi.spyOn(stage, 'clientHeight', 'get').mockImplementation(() => height)
  vi.spyOn(stage, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 40, width, height),
  )
  vi.spyOn(image, 'naturalWidth', 'get').mockImplementation(() => naturalWidth)
  vi.spyOn(image, 'naturalHeight', 'get').mockImplementation(() => naturalHeight)
  let resized!: ResizeObserverCallback
  const disconnect = vi.fn<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        resized = cb
      }
      observe() {}
      disconnect = disconnect
    },
  )
  const changed = vi.fn<(value: ZoomStatus) => void>()
  const view = mountImageViewport(stage, target, changed)
  cleanups.push(view.dispose)
  const resize = (w: number, h: number) => {
    width = w
    height = h
    resized([], {} as ResizeObserver)
  }
  const load = (w: number, h: number) => {
    naturalWidth = w
    naturalHeight = h
    image.dispatchEvent(new Event('load'))
  }
  const pointer = (type: string, x: number, y: number, id = 1) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: id,
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
      }),
    )
  const click = (x: number, y: number) =>
    target.dispatchEvent(
      new MouseEvent('click', { bubbles: true, detail: 1, clientX: x, clientY: y }),
    )
  const wheel = (deltaY: number, extra: WheelEventInit = {}) =>
    stage.dispatchEvent(
      // happy-dom's WheelEvent does not carry pointer coordinates or modifiers.
      Object.assign(new Event('wheel', { cancelable: true }), {
        clientX: 100,
        clientY: 240,
        deltaY,
        ...extra,
      }),
    )
  const gesture = (name: string, scale: number) =>
    stage.dispatchEvent(
      Object.assign(new Event(name, { cancelable: true }), { clientX: 100, clientY: 240, scale }),
    )
  const key = (name: string, extra: KeyboardEventInit = {}) =>
    dialog.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: name, ...extra }))
  const status = () => changed.mock.calls.at(-1)?.[0]
  const size = () => [parseFloat(target.style.width), parseFloat(target.style.height)]
  const origin = () => [stage.scrollLeft, stage.scrollTop]
  return {
    view,
    resize,
    load,
    changed,
    status,
    size,
    origin,
    stage,
    target,
    click,
    key,
    pointer,
    wheel,
    gesture,
    disconnect,
  }
}
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

it('uses true image dimensions, tracks a fitted resize and preserves the centre at actual size', () => {
  const { view, resize, size, status, origin, stage, load } = setup()
  expect(size()).toEqual([500, 250])
  expect(status()).toMatchObject({ mode: 'fit', percent: 25 })
  resize(800, 600)
  expect(size()).toEqual([800, 400])
  view.select('actual')
  expect(size()).toEqual([2000, 1000])
  expect(origin()).toEqual([600, 200])
  stage.scrollLeft = 1000
  resize(400, 300)
  expect(origin()).toEqual([1200, 350])
  view.select('fit')
  expect(origin()).toEqual([0, 0])
  load(120, 80)
  expect(size()).toEqual([120, 80])
  expect(status()?.percent).toBe(100)
  resize(0, 0)
  expect(size()).toEqual([120, 80])
})

it('fits a tall or wide diagram without panning through a zoomed letterbox', () => {
  const { view, size, origin, status } = setup('<svg viewBox="-5 5 15000 300"></svg>')
  expect(size()).toEqual([500, 10])
  view.zoomBy(2)
  expect(size()).toEqual([1000, 20])
  expect(origin()).toEqual([250, 0])
  view.select('actual')
  expect(size()).toEqual([15000, 300])
  expect(origin()).toEqual([7250, 0])
  view.zoomBy(1e9)
  expect(status()?.canZoomIn).toBe(false)
  expect(size()[0]).toBeLessThanOrEqual(65536)
})

it.each(['0 0 0 2', '0 0 1 Infinity', '0 0 -5 1', 'bad'])(
  'handles invalid SVG dimensions (%s)',
  (viewBox) => {
    const { size } = setup('<svg viewBox="' + viewBox + '"></svg>')
    expect(size()).toEqual([500, 400])
  },
)

it('centres a click on the selected point and separates a short click from a drag', () => {
  const { stage, click, origin, pointer, status, changed } = setup()
  click(100, 240)
  expect(origin()).toEqual([300, 300])
  expect(status()?.mode).toBe('actual')
  changed.mockClear()
  pointer('pointerdown', 100, 240)
  pointer('pointermove', 90, 220, 2)
  expect(origin()).toEqual([300, 300])
  pointer('pointermove', 90, 220)
  expect(origin()).toEqual([310, 320])
  pointer('pointermove', 70, 200)
  pointer('pointerup', 70, 200)
  click(70, 200)
  expect(origin()).toEqual([330, 340])
  expect(changed).not.toHaveBeenCalled()
  expect(stage.hasAttribute('data-dragging')).toBe(false)
  pointer('pointerdown', 80, 210)
  pointer('pointermove', 81, 210)
  pointer('pointerup', 81, 210)
  click(81, 210)
  expect(status()?.mode).toBe('fit')
})

it('preserves native scrolling and combines wheel zoom samples into one frame around the pointer', async () => {
  const { changed, wheel, size, origin } = setup()
  changed.mockClear()
  expect(wheel(10)).toBe(true)
  expect(wheel(-55, { ctrlKey: true })).toBe(false)
  expect(wheel(-55, { metaKey: true })).toBe(false)
  expect(changed).not.toHaveBeenCalled()
  await frame()
  expect(changed).toHaveBeenCalledTimes(1)
  expect(size()[0]).toBeGreaterThan(600)
  expect(origin()[0]! + 100).toBeCloseTo(size()[0]! * 0.2)
  expect(origin()[1]! + 200).toBeCloseTo(size()[1]! * 0.5)
})

it('uses absolute pinch scales, ignores duplicate wheel events and cancels pending work on exit', async () => {
  const { gesture, view, wheel, changed, size, origin, disconnect } = setup()
  expect(gesture('gesturestart', 1)).toBe(false)
  expect(gesture('gesturechange', 1.5)).toBe(false)
  expect(gesture('gesturechange', 2)).toBe(false)
  expect(wheel(-100, { ctrlKey: true })).toBe(false)
  expect(gesture('gestureend', 2)).toBe(false)
  await frame()
  expect(size()).toEqual([1000, 500])
  expect(origin()).toEqual([100, 50])
  changed.mockClear()
  wheel(-80, { ctrlKey: true })
  view.dispose()
  expect(disconnect).toHaveBeenCalled()
  expect(wheel(-80, { ctrlKey: true })).toBe(true)
  await frame()
  expect(changed).not.toHaveBeenCalled()
})

it('offers keyboard zoom and bounded panning from any control, without intercepting composition or window shortcuts', () => {
  const { key, origin, status, changed } = setup()
  expect(key('=', { isComposing: true })).toBe(true)
  expect(key('+', { metaKey: true })).toBe(true)
  expect(key('Escape')).toBe(true)
  expect(key('1')).toBe(false)
  expect(origin()).toEqual([750, 300])
  changed.mockClear()
  expect(key('ArrowDown')).toBe(false)
  expect(origin()[1]).toBeGreaterThan(300)
  key('End')
  expect(origin()).toEqual([1500, 600])
  key('ArrowRight')
  expect(origin()).toEqual([1500, 600])
  key('Home')
  expect(origin()).toEqual([0, 0])
  expect(changed).not.toHaveBeenCalled()
  key('0')
  expect(status()?.mode).toBe('fit')
  key('+')
  expect(status()?.percent).toBeGreaterThan(25)
  key('-')
  expect(status()?.percent).toBe(25)
})

it('does not refresh the toolbar at either zoom limit and rejects malformed input', async () => {
  const { view, changed, wheel, size } = setup()
  changed.mockClear()
  view.zoomBy(-1)
  view.zoomBy(NaN)
  view.zoomBy(0.5)
  wheel(90, { ctrlKey: true })
  await frame()
  expect(changed).not.toHaveBeenCalled()
  expect(size()).toEqual([500, 250])
  view.zoomBy(1000)
  changed.mockClear()
  view.zoomBy(2)
  expect(changed).not.toHaveBeenCalled()
})

it('ends dragging when the active pointer is cancelled or capture is lost', () => {
  const { view, stage, origin, pointer } = setup()
  view.select('actual')
  for (const end of ['pointercancel', 'lostpointercapture']) {
    pointer('pointerdown', 130, 130)
    pointer('pointermove', 110, 90)
    expect(stage.hasAttribute('data-dragging')).toBe(true)
    const before = origin()
    pointer(end, 110, 90)
    pointer('pointermove', 10, 20)
    expect(origin()).toEqual(before)
    expect(stage.hasAttribute('data-dragging')).toBe(false)
  }
})

it('keeps proportions and a fractional scale for giant diagrams while bounding layout dimensions', () => {
  const { view, size, origin, key, status } = setup('<svg viewBox="0 0 100000 1000"></svg>')
  expect(size()).toEqual([500, 5])
  expect(status()).toMatchObject({ percent: 0.5, mode: 'fit', actualLimited: true })
  key('1')
  expect(size()).toEqual([65536, 655.36])
  expect(status()).toMatchObject({ percent: 66, canZoomIn: false })
  key('End')
  expect(origin()[0]).toBe(65536 - 500)
  view.select('fit')
  expect(origin()).toEqual([0, 0])
  expect(size()).toEqual([500, 5])
})

it('skips redundant control updates on fractional pinch steps while still moving the pixels', async () => {
  const { view, wheel, changed, size } = setup()
  view.zoomBy(2)
  const width = size()[0]!
  changed.mockClear()
  wheel(-0.1, { metaKey: true })
  await frame()
  expect(size()[0]).toBeGreaterThan(width)
  expect(changed).not.toHaveBeenCalled()
})
