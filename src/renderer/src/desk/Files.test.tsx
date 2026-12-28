// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { invoke } from '../ipc'
import { Files } from './Files'
import type { NoteSummary } from '../../../core/storage'
vi.mock('../ipc', () => ({ invoke: vi.fn<typeof invoke>() }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
it('pages metadata by allowed note IDs and hashes only after an explicit duplicate scan', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const notes = Array.from(
    { length: 501 },
    (_, i) => ({ id: String(i), title: String(i) }) as NoteSummary,
  )
  const file = { id: 'a', name: 'Report.pdf', noteId: '0', size: 12345, mime: 'application/pdf' }
  const mock = vi
    .mocked(invoke)
    .mockResolvedValueOnce([
      file,
      { ...file, id: 'b' },
      { ...file, noteId: 'outside', name: 'Hidden' },
    ])
    .mockResolvedValueOnce([])
    .mockResolvedValue('shared')
  const open = vi.fn<(id: string) => void>()
  await act(async () => root.render(<Files notes={notes} open={open} />))
  expect(mock).toHaveBeenCalledTimes(2)
  expect(mock).toHaveBeenLastCalledWith('attachment_inventory', { ids: ['500'] })
  expect(host.textContent).not.toContain('Hidden')
  const select = host.querySelector('select')!
  await act(async () => {
    select.value = 'duplicates'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(mock).toHaveBeenCalledTimes(4)
  expect(mock).toHaveBeenLastCalledWith('attachment_digest', { id: 'b' })
  host.querySelector('button')!.click()
  expect(open).toHaveBeenCalledWith('0')
  act(() => root.unmount())
})
