// @vitest-environment happy-dom
import { act, useLayoutEffect, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', true))

const { usePaneTab } = await import('../areas')
const { useMenuEvent, useWindowCommands } = await import('./dispatch')

afterEach(() => unmountAll())

it('runs the handler of the render on screen for a menu event that follows a change at once', () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const seen: number[] = []
  // The sidebar's menu item toggles what the last render showed. A second pick right after the
  // first one's change was on screen ran the handler of the render before it, and undid nothing.
  const hook = renderHook(
    () => {
      const [count, setCount] = useState(0)
      useMenuEvent('devot://probe', 'devot:probe', () => seen.push(count))
      useLayoutEffect(() => {
        if (count === 1) window.dispatchEvent(new CustomEvent('devot:probe'))
      }, [count])
      return setCount
    },
    { props: undefined },
  )
  act(() => hook.current(1))
  expect(seen).toEqual([1])
})

it('checks for a sheet only when a window command would run', () => {
  const run = vi.fn<() => void>()
  renderHook(() => useWindowCommands({ 'view.sidebar': { run } }), { props: undefined })
  renderHook(() => usePaneTab(() => {}), { props: undefined })
  const sheet = document.createElement('dialog')
  sheet.setAttribute('open', '')
  document.body.append(sheet)
  const query = vi.spyOn(document, 'querySelector')
  const press = (key: string, code: string, metaKey = false) =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key, code, metaKey, bubbles: true, cancelable: true }),
    )
  try {
    press('a', 'KeyA')
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('dialog'))
    press('/', 'Slash', true)
    expect(run).not.toHaveBeenCalled()
    sheet.setAttribute('data-closing', '')
    press('/', 'Slash', true)
    expect(run).toHaveBeenCalledOnce()
  } finally {
    query.mockRestore()
    sheet.remove()
  }
})

it('only handles available unmodified side buttons outside sheets', () => {
  const run = vi.fn<() => void>()
  renderHook(() => useWindowCommands({ 'note.back': { run } }), { props: undefined })
  const press = (button: number, ctrlKey = false) =>
    window.dispatchEvent(new MouseEvent('mousedown', { button, ctrlKey, cancelable: true }))
  expect(press(3)).toBe(false)
  expect(press(4)).toBe(true)
  expect(press(3, true)).toBe(true)
  expect(press(2)).toBe(true)
  const sheet = document.createElement('dialog')
  sheet.setAttribute('open', '')
  document.body.append(sheet)
  try {
    expect(press(3)).toBe(true)
  } finally {
    sheet.remove()
  }
  expect(run).toHaveBeenCalledTimes(1)
})
