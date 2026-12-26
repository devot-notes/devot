import { useEffect, useState } from 'react'
import { currentLocale, format, t } from './i18n'
import { readHealth } from './libraryHealth'
import type { MirrorStatus } from './mirror'
import type { SyncSnapshot } from './sync'

export interface HealthContext {
  failedSaves: number
  sync: SyncSnapshot
  mirror: MirrorStatus
  rebuild: () => Promise<void>
}

export function LibraryHealth({
  context,
  busy,
  close,
}: {
  context: HealthContext
  busy: boolean
  close: () => void
}) {
  const [open, setOpen] = useState(false)
  const [health, setHealth] = useState<Awaited<ReturnType<typeof readHealth>>>()
  useEffect(() => {
    if (!open) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      const snapshot = await readHealth()
      if (!active) return
      setHealth(snapshot)
      timer = setTimeout(() => void refresh(), 5000)
    }
    void refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [open])
  const { sync, mirror, failedSaves } = context
  const counts = health?.counts
  const semantic = health?.semantic
  const num = (n: number) => n.toLocaleString(currentLocale())
  const missing = t('backups.unavailable')
  const depth = (n: number | undefined) =>
    n === undefined ? missing : format(t('backups.pending'), { count: num(n) })
  const row = (title: string, value: string) => (
    <div>
      <dt>{title}</dt>
      <dd>{value}</dd>
    </div>
  )
  return (
    <section className="library-health">
      <button
        type="button"
        className="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          setHealth(undefined)
        }}
      >
        {t('backups.health')}
      </button>
      {open && (
        <div>
          <dl>
            {row(t('backups.notes'), counts ? num(counts.notes) : missing)}
            {row(t('backups.failedSaves'), num(failedSaves))}
            {row(t('backups.search'), depth(counts?.search))}
            {row(t('backups.ocr'), depth(counts?.attachments))}
            {row(
              t('backups.semantic'),
              semantic?.state === 'ready'
                ? t('backups.ready')
                : semantic?.state === 'indexing'
                  ? depth(Math.max(0, semantic.total - semantic.done))
                  : semantic?.state === 'starting'
                    ? t('backups.starting')
                    : semantic?.state === 'locked'
                      ? t('backups.locked')
                      : missing,
            )}
            {row(
              t('backups.sync'),
              !sync.enabled
                ? t('syncSettings.state.off')
                : sync.status.state === 'idle' && counts?.pendingSync
                  ? depth(counts.pendingSync)
                  : t(`syncSettings.state.${sync.status.state}`),
            )}
            {row(
              t('backups.mirror'),
              !mirror.folder
                ? t('syncSettings.state.off')
                : mirror.paused
                  ? t('syncSettings.state.paused')
                  : mirror.keptCount
                    ? format(t('backups.kept'), { count: num(mirror.keptCount) })
                    : t('backups.enabled'),
            )}
          </dl>
          <button
            type="button"
            className="button"
            aria-disabled={busy}
            onClick={() => {
              if (busy) return
              close()
              void context.rebuild()
            }}
          >
            {t('command.rebuildSearchIndex')}
          </button>
        </div>
      )}
    </section>
  )
}
