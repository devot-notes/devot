// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NoteTitle } from './NoteTitle'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const unmounts: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

function mount(overrides: Partial<ComponentProps<typeof NoteTitle>> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn<(value: string) => void>()
  const onEnter = vi.fn<() => void>()
  const onArrowDown = vi.fn<() => void>()
  const props: ComponentProps<typeof NoteTitle> = {
    ariaLabel: 'Title',
    placeholder: 'Untitled',
    value: 'Plan',
    readOnly: false,
    onChange,
    onEnter,
    onArrowDown,
    ...overrides,
  }
  const render = (next: ComponentProps<typeof NoteTitle>) =>
    act(() => root.render(<NoteTitle {...next} />))
  render(props)
  unmounts.push(() => {
    act(() => root.unmount())
    host.remove()
  })
  const field = () => host.querySelector<HTMLTextAreaElement>('textarea.title')!
  return { field, onChange, onEnter, onArrowDown, rerender: render, props }
}

describe('NoteTitle', () => {
  it('fits its height to its wrapped content through the CSSOM and refits on width change', () => {
    let observedCallback: ResizeObserverCallback | undefined
    const disconnect = vi.fn<() => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          observedCallback = cb
        }
        observe() {}
        disconnect = disconnect
      },
    )
    let scrollHeight = 68
    vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(
      () => scrollHeight,
    )
    const { field, rerender, props } = mount({ value: 'A long title that wraps across two lines' })
    expect(field().style.height).toBe('68px')

    scrollHeight = 102
    observedCallback?.(
      [{ contentRect: { width: 320 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    )
    expect(field().style.height).toBe('102px')

    scrollHeight = 34
    rerender({ ...props, value: 'Short' })
    expect(field().style.height).toBe('34px')
  })

  it('finishes the title on Enter, prevents newlines on Shift+Enter, and leaves IME Enter alone', () => {
    const { field, onEnter } = mount()
    const el = field()

    const plain = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    act(() => {
      el.dispatchEvent(plain)
    })
    expect(plain.defaultPrevented).toBe(true)
    expect(onEnter).toHaveBeenCalledTimes(1)

    const shifted = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      el.dispatchEvent(shifted)
    })
    expect(shifted.defaultPrevented).toBe(true)
    expect(onEnter).toHaveBeenCalledTimes(1)

    const ime = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    Object.defineProperty(ime, 'keyCode', { value: 229 })
    act(() => {
      el.dispatchEvent(ime)
    })
    expect(ime.defaultPrevented).toBe(false)
    expect(onEnter).toHaveBeenCalledTimes(1)
  })

  it('moves to the body on ArrowDown when the title is one line or the caret is on the last line', () => {
    const { field, onArrowDown } = mount({ value: 'Short' })
    const el = field()
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    act(() => {
      el.dispatchEvent(down)
    })
    expect(down.defaultPrevented).toBe(true)
    expect(onArrowDown).toHaveBeenCalledTimes(1)
  })
})
