// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { LibraryDialogs } from './LibraryDialogs'

vi.mock('../BackupsDialog', () => new Promise(() => {}))

it('lets Escape cancel Backups while the dialog module is loading', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const closeBackups = vi.fn<() => void>()
  const props = { sheets: { backupsOpen: true, closeBackups } } as unknown as ComponentProps<
    typeof LibraryDialogs
  >
  try {
    act(() => root.render(<LibraryDialogs {...props} />))
    const dialog = host.querySelector('dialog')
    expect(dialog?.open).toBe(true)
    act(() => void dialog?.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(closeBackups).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
