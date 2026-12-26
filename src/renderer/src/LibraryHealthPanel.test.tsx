// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { mockTauri } from '../../../tests/support/tauri-events'
import { BackupsDialog } from './BackupsDialog'
import { MIRROR_OFF } from './mirror'
import { SYNC_OFF } from './sync'
import { t } from './i18n'

vi.hoisted(() => {
  vi.stubGlobal('DEVOT_UI_TEST', false)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

it('keeps restore disabled in read-only mode, refreshes after repair and stops polling on collapse', async () => {
  vi.useFakeTimers()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  let locked = true
  let attachments = 0
  const ipc = mockTauri((cmd) => {
    if (cmd === 'backups_list')
      return { backups: [{ id: 'raw', createdAt: 100, size: 1, verified: false }], lastError: null }
    if (cmd === 'semantic_status') return { state: locked ? 'locked' : 'ready' }
    if (locked) return Promise.reject('E_LOCKED')
    if (cmd === 'retry_attachment_text') return (attachments = 13)
    if (cmd === 'library_health') return { notes: 231, attachments, search: 0, pendingSync: 0 }
    return null
  })
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text)
  const click = async (text: string) => {
    const el = button(text)
    expect(el).toBeDefined()
    await act(async () => el?.click())
  }
  try {
    await act(async () =>
      root.render(
        <BackupsDialog
          readOnly
          health={{
            core: undefined,
            failedSaves: 0,
            sync: SYNC_OFF,
            mirror: MIRROR_OFF,
            rebuild: vi.fn<() => Promise<void>>(),
          }}
          onClose={vi.fn<() => void>()}
          onRestore={vi.fn<(id: string) => Promise<void>>()}
        />,
      ),
    )
    expect(button(t('backups.restore'))?.getAttribute('aria-disabled')).toBe('true')
    expect(ipc.invoked).not.toContain('library_health')
    await click(t('backups.health'))
    expect(host.textContent).toContain(t('backups.locked'))
    expect(host.textContent).toContain(t('backups.unavailable'))
    await click(t('backups.retryText'))
    expect(host.textContent).toContain(t('backups.retryFailed'))
    locked = false
    await click(t('backups.retryText'))
    expect(host.querySelector('[role=status]')?.textContent).toContain('13')
    expect(host.querySelector('dl')?.textContent).toContain('231')
    attachments = 17
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(host.querySelector('dl')?.textContent).toContain('17')
    await click(t('backups.health'))
    const calls = ipc.invoked.length
    await act(() => vi.advanceTimersByTimeAsync(10000))
    expect(ipc.invoked.length).toBe(calls)
  } finally {
    act(() => root.unmount())
    host.remove()
    ipc.clear()
    vi.useRealTimers()
  }
})
