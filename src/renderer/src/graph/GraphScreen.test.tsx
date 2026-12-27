// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { GraphScreen } from './GraphScreen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('opens a labelled surface immediately, lets the user leave and loads the graph tools before the layout', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const close = vi.fn<() => void>()
  const draw = () =>
    root.render(<GraphScreen core={undefined} onOpenNote={() => {}} onClose={close} />)
  try {
    act(draw)
    expect(host.querySelector('[aria-label="Graph View"] [role="status"]')?.textContent).toContain(
      'Loading graph',
    )
    act(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })),
    )
    expect(close).toHaveBeenCalledOnce()
    act(() => root.render(null))
    await act(async () => {
      await import('./GraphView')
    })
    expect(host.textContent).toBe('')
    await act(async () => {
      draw()
    })
    expect(host.querySelector('.graph-topbar')).not.toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading graph')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
