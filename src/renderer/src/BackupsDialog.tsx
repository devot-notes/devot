import { useCallback, useEffect, useRef, useState } from 'react'
import { errorCode } from '../../core/errors'
import { backupNow, listBackups, type BackupInfo } from './backups'
import { LibraryHealth, type HealthContext } from './LibraryHealthPanel'
import { ConfirmDialog } from './ConfirmDialog'
import { exactDate, fileSize } from './format'
import { currentLocale, format, t, type MessageKey } from './i18n'
import { failureText, logFailure } from './failure'
import { useModalDialog } from './modalDialog'

interface Failure {
  message: MessageKey
  code: string
}

const restoreFailure = (code: string): Failure => ({
  message:
    code === 'E_BACKUP_SAVE_FAILED'
      ? 'backups.restoreSaveFailed'
      : code === 'E_BACKUP_RESTORE_WINDOWS'
        ? 'backups.restoreWindows'
        : code === 'E_BACKUP_SYNC_ON'
          ? 'backups.restoreSyncOn'
          : 'backups.restoreFailed',
  code,
})

function backupRows(backups: BackupInfo[], locale: string) {
  const rows = backups.map((b) => ({ ...b, date: exactDate(b.createdAt, locale) }))
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const group = groups.get(row.date)
    if (group) group.push(row)
    else groups.set(row.date, [row])
  }
  // The native list is newest first. Number from the oldest copy so a new one
  // at the same displayed time leaves the existing numbers alone.
  for (const group of groups.values()) {
    if (group.length === 1) continue
    group.forEach((row, index) => {
      row.date += ' · #' + (group.length - index).toLocaleString(locale)
    })
  }
  return rows
}

/** The local backups, newest first: back up now, or restore one after confirming. */
export function BackupsDialog(props: {
  health: HealthContext
  onRestore: (id: string) => Promise<void>
  onClose: () => void
  /** Backing up still works; a restore would change the notes, after the trial without a licence. */
  readOnly?: boolean
}) {
  const done = useRef<HTMLButtonElement>(null)
  const [backups, setBackups] = useState<BackupInfo[]>()
  const [error, setError] = useState<Failure>()
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<{ id: string; date: string }>()
  const locale = currentLocale()

  const load = useCallback(
    () =>
      listBackups().then(
        (status) => {
          setBackups(status.backups)
          if (status.lastError) setError({ message: 'backups.failed', code: status.lastError })
        },
        (e: unknown) =>
          setError({
            message: 'backups.listFailed',
            code: logFailure(errorCode(e), 'W_BACKUPS_FAILED'),
          }),
      ),
    [],
  )

  const dialog = useModalDialog({
    onCancel: props.onClose,
    busy,
    followClose: true,
    // Opens on Done, so Return dismisses the sheet and never takes a backup.
    onOpen: () => done.current?.focus(),
  })

  useEffect(() => {
    void load()
  }, [load])

  const run = async (work: () => Promise<unknown>, failure: (code: string) => Failure) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
    } catch (e) {
      setError(failure(logFailure(errorCode(e), 'W_BACKUPS_FAILED')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog {...dialog} className="sheet backups" aria-labelledby="backups-title">
      <h2 id="backups-title" className="sheet-title">
        {t('backups.title')}
      </h2>
      <p className="sheet-detail">{t('backups.detail')}</p>
      {error ? (
        <p role="alert" className="sheet-error">
          {failureText(error.message, error.code)}
        </p>
      ) : null}
      {backups === undefined ? null : backups.length === 0 ? (
        <p className="sheet-detail">{t('backups.empty')}</p>
      ) : (
        <ul className="backup-list" aria-labelledby="backups-title">
          {backupRows(backups, locale).map((b) => {
            const { date } = b
            return (
              <li key={b.id} className="backup-row">
                <span className="backup-date">{date}</span>
                {b.verified === false ? (
                  <span className="backup-note">{t('backups.unverified')}</span>
                ) : null}
                <span className="backup-size">{fileSize(b.size, locale)}</span>
                <button
                  type="button"
                  className="button"
                  aria-disabled={busy || props.readOnly}
                  aria-label={format(t('backups.restoreLabel'), { date })}
                  onClick={() => {
                    if (!busy && !props.readOnly) setConfirm({ id: b.id, date })
                  }}
                >
                  {t('backups.restore')}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <LibraryHealth
        readOnly={props.readOnly}
        backups={backups}
        context={props.health}
        busy={busy}
        close={props.onClose}
      />
      <div className="confirm-actions">
        <button
          type="button"
          className="button"
          aria-disabled={busy}
          onClick={() => {
            if (!busy)
              void run(
                () => backupNow().then(load),
                (code) => ({ message: 'backups.failed', code }),
              )
          }}
        >
          {t('backups.now')}
        </button>
        <button
          type="button"
          className="button button-default"
          aria-disabled={busy}
          ref={done}
          onClick={() => {
            if (!busy) props.onClose()
          }}
        >
          {t('backups.done')}
        </button>
      </div>
      {confirm ? (
        <ConfirmDialog
          message={format(t('backups.confirmRestore'), { date: confirm.date })}
          detail={t('backups.confirmRestoreDetail')}
          confirm={t('backups.confirm')}
          onConfirm={() => {
            const id = confirm.id
            setConfirm(undefined)
            void run(() => props.onRestore(id), restoreFailure)
          }}
          onCancel={() => setConfirm(undefined)}
        />
      ) : null}
    </dialog>
  )
}
