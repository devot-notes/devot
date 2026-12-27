// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { LayoutControl } from './LayoutControl'

it('moves across available layouts, wrapping and leaving modified arrows to window commands', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const change = vi.fn<(layout: string, keyboard: boolean) => void>()
  try {
    act(() =>
      root.render(
        <LayoutControl
          view="test"
          layout="list"
          layouts={['list', 'gallery', 'table']}
          onChange={change}
        />,
      ),
    )
    const buttons = host.querySelectorAll('button')
    const press = (i: number, key: string, metaKey = false) =>
      buttons[i]!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, metaKey }),
      )
    expect(press(0, 'ArrowRight', true)).toBe(true)
    expect(press(0, 'ArrowLeft')).toBe(false)
    expect(press(0, 'ArrowRight')).toBe(false)
    expect(press(1, 'End')).toBe(false)
    expect(press(2, 'Home')).toBe(false)
    expect(document.activeElement).toBe(buttons[0])
    expect(change.mock.calls).toEqual([
      ['table', true],
      ['gallery', true],
      ['table', true],
    ])
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
