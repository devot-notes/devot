// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import * as clipboard from '../clipboard'
import { DiagramViewer } from './DiagramViewer'
import type { DiagramPreview } from './mermaid'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function show(viewBox = '0 0 100 2000') {
  const host = document.createElement('div')
  const opener = document.createElement('button')
  document.body.append(opener, host)
  opener.focus()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  const close = vi.fn<() => void>()
  const release = vi.fn<() => void>()
  const mount = vi.fn<DiagramPreview['mount']>((container) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', viewBox)
    container.append(svg)
    return release
  })
  const source = 'flowchart LR\n  A --> B\n  click B "https://example.com/"\n'
  const diagram = { label: 'Diagram: Route', mount, source }
  root = createRoot(host)
  act(() => root!.render(<DiagramViewer diagram={diagram} close={close} />))
  const dialog = document.querySelector('dialog')!
  const stage = dialog.querySelector<HTMLElement>('.diagram-stage')!
  const sheet = stage.querySelector<HTMLElement>('.diagram-sheet')!
  const button = (name: string) =>
    Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === name || b.textContent === name,
    )!
  const press = (key: string) =>
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true }),
      )
    })
  return { stage, sheet, dialog, opener, mount, release, press, button, close, source }
}

it('fits the diagram itself, steps to its natural size and keeps the drawing mounted through navigation', async () => {
  const { stage, sheet, dialog, opener, mount, release, press, button, close } = show()
  expect(dialog.getAttribute('aria-label')).toBe('Diagram: Route')
  expect(document.activeElement).toBe(button('Close'))
  press('Tab')
  expect(document.activeElement).toBe(stage)
  expect([sheet.style.width, sheet.style.height]).toEqual(['20px', '400px'])
  expect(button('Fit to Window').textContent).toBe('20%')
  const svg = sheet.querySelector('svg')!
  act(() => button('Actual Size').click())
  expect([sheet.style.width, sheet.style.height]).toEqual(['100px', '2000px'])
  expect(stage.scrollTop).toBe(800)
  press('End')
  expect(stage.scrollTop).toBe(1600)
  expect(stage.scrollLeft).toBe(0)
  act(() => button('Zoom In').click())
  expect(parseFloat(sheet.style.height)).toBeGreaterThan(2000)
  press('0')
  expect(stage.scrollTop).toBe(0)
  expect(stage.dataset['pan']).toBe('false')
  expect(sheet.querySelector('svg')).toBe(svg)
  expect(mount).toHaveBeenCalledOnce()
  act(() => button('Close').click())
  expect(close).toHaveBeenCalledOnce()
  await act(async () => root?.unmount())
  root = undefined
  expect(release).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(opener)
})

it('copies only the exact source on request, never interpreting the contents', async () => {
  const write = vi.spyOn(clipboard, 'writeClipboardText').mockResolvedValue(undefined)
  const open = vi.spyOn(window, 'open').mockImplementation(() => null)
  const { source, button, dialog } = show()
  expect(write).not.toHaveBeenCalled()
  expect(dialog.innerHTML).not.toContain('example.com')
  expect(dialog.querySelector('a')).toBeNull()
  await act(async () => button('Copy Source').click())
  expect(write).toHaveBeenCalledExactlyOnceWith(source)
  expect(button('Copied')).toBeDefined()
  expect(open).not.toHaveBeenCalled()
})

it('reports clipboard failures without exposing the source or error contents', async () => {
  const write = vi
    .spyOn(clipboard, 'writeClipboardText')
    .mockRejectedValueOnce(new Error('private text'))
    .mockResolvedValue(undefined)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { source, button, dialog } = show()
  await act(async () => button('Copy Source').click())
  expect(warn).toHaveBeenCalledExactlyOnceWith('W_DIAGRAM_COPY_FAILED')
  expect(dialog.textContent).not.toContain(source)
  expect(dialog.textContent).not.toContain('private text')
  await act(async () => button('Could Not Copy').click())
  expect(write).toHaveBeenCalledTimes(2)
  expect(button('Copied')).toBeDefined()
})

it('labels the bounded detail level accurately when 100% is too large', () => {
  const { sheet, button } = show('0 0 100000 1000')
  expect(button('Fit to Window').textContent).toBe('0.5%')
  expect(button('Actual Size')).toBeUndefined()
  act(() => button('Maximum Zoom').click())
  expect(sheet.style.width).toBe('65536px')
  expect(button('Zoom In').disabled).toBe(true)
})
