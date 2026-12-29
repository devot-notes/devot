// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { mockTauri } from '../../../tests/support/tauri-events'
import { BackupsDialog } from './BackupsDialog'
import { exactDate } from './format'
import { currentLocale, format, t } from './i18n'
import { MIRROR_OFF } from './mirror'
import { SYNC_OFF } from './sync'

vi.hoisted(() => {
  vi.stubGlobal('DEVOT_UI_TEST', false)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

it('keeps colliding restore times distinct through a refresh and confirms the selected copy', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const at = Date.UTC(2026, 9, 9, 9)
  const first = { id: 'first', createdAt: at + 103, size: 100_000 }
  const second = { ...first, id: 'second', createdAt: at + 891 }
  const unique = { ...first, id: 'other', createdAt: at - 60_000 }
  const third = { ...second, id: 'third', verified: false }
  let backups = [second, unique, first]
  const ipc = mockTauri((cmd) => {
    if (cmd === 'backups_list') return { backups, lastError: null }
    if (cmd === 'backup_now') {
      backups = [third, ...backups]
      return third
    }
    return null
  })
  const restore = vi.fn<(id: string) => Promise<void>>(async () => {})
  const dates = () => [...host.querySelectorAll('.backup-date')].map((el) => el.textContent)
  const date = exactDate(at, currentLocale())
  const other = exactDate(unique.createdAt, currentLocale())
  try {
    await act(async () =>
      root.render(
        <BackupsDialog
          health={{
            core: undefined,
            failedSaves: 0,
            sync: SYNC_OFF,
            mirror: MIRROR_OFF,
            rebuild: vi.fn<() => Promise<void>>(),
          }}
          onClose={vi.fn<() => void>()}
          onRestore={restore}
        />,
      ),
    )
    expect(dates()).toEqual([date + ' · #2', other, date + ' · #1'])
    const now = [...host.querySelectorAll('button')].find((b) => b.textContent === t('backups.now'))
    await act(async () => now!.click())
    expect(dates()).toEqual([date + ' · #3', date + ' · #2', other, date + ' · #1'])
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.backup-row button')]
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(
      dates().map((label) => format(t('backups.restoreLabel'), { date: label! })),
    )
    await act(async () => buttons[1]!.click())
    expect(host.querySelector('#confirm-message')?.textContent).toBe(
      format(t('backups.confirmRestore'), { date: date + ' · #2' }),
    )
    expect(restore).not.toHaveBeenCalled()
    await act(async () =>
      host.querySelector<HTMLButtonElement>('.confirm .button-default')!.click(),
    )
    expect(restore.mock.calls).toEqual([[second.id]])
  } finally {
    act(() => root.unmount())
    host.remove()
    ipc.clear()
  }
})
