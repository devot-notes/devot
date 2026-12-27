// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { ImageViewer } from './ImageViewer'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  delete document.documentElement.dataset['motion']
  vi.restoreAllMocks()
})

function show() {
  const host = document.createElement('div')
  const opener = document.createElement('button')
  document.body.append(opener, host)
  opener.focus()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(2000)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1000)
  const close = vi.fn<() => void>()
  root = createRoot(host)
  act(() =>
    root!.render(
      <ImageViewer
        image={{ src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA==', alt: 'Flow' }}
        onClose={close}
      />,
    ),
  )
  const dialog = document.querySelector('dialog')!
  const stage = dialog.querySelector<HTMLElement>('.image-viewer-stage')!
  const image = dialog.querySelector('img')!
  const [fit, actual] = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.segment'))
  const done = dialog.querySelector<HTMLButtonElement>('.media-tools > button:last-child')
  const key = (value: string, shiftKey = false) =>
    act(() => {
      const e = new KeyboardEvent('keydown', {
        key: value,
        shiftKey,
        bubbles: true,
        cancelable: true,
      })
      document.activeElement?.dispatchEvent(e)
      expect(e.defaultPrevented).toBe(true)
    })
  return { dialog, opener, stage, image, fit, actual, done, key, close }
}

it('keeps the viewer Tab loop and restores focus to its opener', async () => {
  const { dialog, opener, fit, actual, done, stage, key, close } = show()
  expect(dialog.getAttribute('aria-label')).toBe('Image Viewer: Flow')
  expect(document.activeElement).toBe(done)
  for (const stop of [actual, fit, stage, done]) {
    key('Tab', true)
    expect(document.activeElement).toBe(stop)
  }
  for (const stop of [stage, fit, actual, done]) {
    key('Tab')
    expect(document.activeElement).toBe(stop)
  }
  act(() => {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  })
  expect(close).toHaveBeenCalledOnce()
  await act(async () => root?.unmount())
  root = undefined
  expect(document.activeElement).toBe(opener)
})

it('shows the true scale, describes the shortcuts, and keeps arbitrary zoom independent of the two presets', () => {
  const { image, dialog, stage, key, fit, actual } = show()
  expect(dialog.textContent).toContain('25%')
  expect(document.getElementById(stage.getAttribute('aria-describedby')!)?.textContent).toContain(
    'arrow',
  )
  key('+')
  expect(dialog.getAttribute('data-zoom')).toBe('custom')
  expect(fit?.getAttribute('aria-pressed')).toBe('false')
  expect(actual?.getAttribute('aria-pressed')).toBe('false')
  expect(parseFloat(image.style.width)).toBeGreaterThan(500)
  act(() => actual!.click())
  expect(dialog.getAttribute('data-zoom')).toBe('actual')
  expect(stage.scrollLeft).toBeCloseTo(750)
  const left = stage.scrollLeft
  key('ArrowRight')
  expect(stage.scrollLeft).toBeGreaterThan(left)
  act(() => image.click())
  expect(fit?.getAttribute('aria-pressed')).toBe('true')
  expect(stage.scrollLeft).toBe(0)
})

it('skips size animations in reduced motion', () => {
  document.documentElement.dataset['motion'] = 'reduced'
  const { image, actual, fit } = show()
  const animate = vi.fn<() => void>()
  Object.defineProperty(image, 'animate', { value: animate })
  vi.spyOn(image, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, parseFloat(image.style.width), parseFloat(image.style.height)),
  )
  act(() => actual!.click())
  expect(image.style.width).toBe('2000px')
  act(() => fit!.click())
  expect(image.style.width).toBe('500px')
  expect(animate).not.toHaveBeenCalled()
})

it('exposes the same progressive zoom to the pointer and the keyboard', () => {
  const { dialog, image, key } = show()
  const plus = dialog.querySelector<HTMLButtonElement>('button[aria-label="Zoom In"]')
  const minus = dialog.querySelector<HTMLButtonElement>('button[aria-label="Zoom Out"]')
  expect(plus?.getAttribute('aria-keyshortcuts')).toContain('+')
  expect(minus?.getAttribute('aria-keyshortcuts')).toBe('-')
  act(() => plus!.click())
  const first = image.style.width
  expect(parseFloat(first)).toBeGreaterThan(500)
  act(() => minus!.click())
  expect(image.style.width).toBe('500px')
  key('+')
  expect(image.style.width).toBe(first)
})
