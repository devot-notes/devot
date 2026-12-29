import { lazy, Suspense, useEffect, useState } from 'react'
import { currentLocale, format, t } from './i18n'
import type { BackupInfo } from './backups'
import type { Core } from './core-client'
import { exactDate } from './format'
import { readHealth, retryAttachmentText, syncHealth } from './libraryHealth'
import type { MirrorStatus } from './mirror'
import type { SyncSnapshot } from './sync'

const LibraryCleanup = lazy(() =>
  import('./LibraryCleanup').then((module) => ({ default: module.LibraryCleanup })),
)

export interface HealthContext {
  scope?: readonly string[] | undefined
  openNote?: (id: string) => void
  core: Core | undefined
  failedSaves: number
  sync: SyncSnapshot
  mirror: MirrorStatus
  rebuild: () => Promise<void>
}

export function LibraryHealth({
  context,
  backups,
  readOnly,
  busy,
  close,
}: {
  readOnly?: boolean | undefined
  backups: BackupInfo[] | undefined
  context: HealthContext
  busy: boolean
  close: () => void
}) {
  const { core, sync, mirror, failedSaves } = context
  const [organize, setOrganize] = useState(false)
  const [retry, setRetry] = useState<number | 'running' | 'failed'>()
  const [open, setOpen] = useState(false)
  const [health, setHealth] = useState<Awaited<ReturnType<typeof readHealth>>>()
  useEffect(() => {
    if (!open || retry === 'running') return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      const snapshot = await readHealth(
        undefined,
        undefined,
        core ? () => core.pendingSaves() : undefined,
      )
      if (!active) return
      setHealth(snapshot)
      timer = setTimeout(() => void refresh(), 5000)
    }
    void refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [open, core, retry])
  const counts = health?.counts
  const semantic = health?.semantic
  const num = (n: number) => n.toLocaleString(currentLocale())
  const missing = t('backups.unavailable')
  const depth = (n: number | undefined) =>
    n === undefined ? missing : format(t('backups.pending'), { count: num(n) })
  const last = backups?.find((item) => item.verified !== false)
  const syncStatus = syncHealth(sync, counts?.pendingSync)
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
            {row(
              t('backups.saves'),
              failedSaves
                ? format(t('backups.saveErrors'), { count: num(failedSaves) })
                : depth(health?.pendingSaves),
            )}
            {row(
              t('backups.latestVerified'),
              last ? exactDate(last.createdAt, currentLocale()) : missing,
            )}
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
              syncStatus.state === 'pending'
                ? depth(syncStatus.count)
                : syncStatus.state === 'attention'
                  ? t('backups.syncAttention')
                  : syncStatus.state === 'unavailable'
                    ? missing
                    : t(`syncSettings.state.${syncStatus.state}`),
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
          <div className="health-actions">
            {core && (
              <button
                className="button"
                type="button"
                disabled={busy || retry === 'running'}
                onClick={() => setOrganize(true)}
              >
                {t('backups.organize')}
              </button>
            )}
            {core && organize && (
              <Suspense fallback={null}>
                <LibraryCleanup
                  key={JSON.stringify(context.scope)}
                  core={core}
                  scope={context.scope}
                  readOnly={readOnly}
                  close={() => setOrganize(false)}
                  openNote={
                    context.openNote
                      ? (id) => {
                          close()
                          context.openNote?.(id)
                        }
                      : undefined
                  }
                />
              </Suspense>
            )}
            <button
              type="button"
              className="button"
              aria-disabled={busy || retry === 'running'}
              onClick={() => {
                if (busy || retry === 'running') return
                close()
                void context.rebuild()
              }}
            >
              {t('command.rebuildSearchIndex')}
            </button>
            <button
              className="button"
              type="button"
              aria-disabled={busy || retry === 'running'}
              onClick={() => {
                if (busy || retry === 'running') return
                setRetry('running')
                void retryAttachmentText().then(setRetry, () => setRetry('failed'))
              }}
            >
              {t('backups.retryText')}
            </button>
          </div>
          {retry !== undefined && (
            <p role="status">
              {retry === 'failed'
                ? t('backups.retryFailed')
                : retry === 'running'
                  ? t('backups.retrying')
                  : format(t('backups.queued'), { count: num(retry) })}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
