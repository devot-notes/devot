// Local backups (see src-tauri/src/backups.rs). The menu and the background
// thread reach the page as Tauri events; App re-sends them as these window
// events, which the UI tests can send too.
import { invoke } from './ipc'
import { bridgeEvent } from './windowEvents'

export interface BackupInfo {
  id: string
  createdAt: number
  size: number
  /** False for a safety copy taken byte for byte from a library that failed its check. */
  verified?: boolean
}

export interface BackupStatus {
  backups: BackupInfo[]
  lastError: string | null
}

export const SHOW_BACKUPS = 'devot:show-backups'
export const BACKUP_FAILED = 'devot:backup-failed'
export const BACKUP_TAKEN = 'devot:backup-taken'
const RESTORE_PREPARE = 'devot:restore-prepare'
const RESTORE_DONE = 'devot:restore-done'

export const listBackups = () => invoke<BackupStatus>('backups_list')
export const backupNow = () => invoke<BackupInfo>('backup_now')

export interface Compaction {
  hold(): Promise<void>
  resume(): unknown
}

/**
 * Replaces the notes with a backup. Compaction is held first, and the
 * restore waits for a running sweep to finish, so no sweep deletes from the
 * restored database the versions it chose from the old one; when the
 * restore fails, sweeps may start again.
 */
export async function restoreBackup(id: string, compaction?: Compaction) {
  await compaction?.hold()
  try {
    await invoke<null>('backup_restore', { id })
  } catch (error) {
    await compaction?.resume()
    throw error
  }
}

/** A failed flush must leave its retry worker alive. An expired round cannot stop it later. */
type Prepare = (signal: AbortSignal) => Promise<(() => void) | undefined>
export function restoreParticipant(
  drain: Prepare,
  reply: (round: number, saved: boolean) => Promise<void>,
  reload: () => void,
) {
  let active: number | undefined
  let stopped = false
  let controller: AbortController | undefined
  return {
    async prepare(round: number) {
      if (active !== undefined) return
      active = round
      controller = new AbortController()
      try {
        const stop = await drain(controller.signal)
        if (active !== round) return
        stop?.()
        stopped = true
      } catch {
        if (active !== round) return
        console.warn('W_RESTORE_PREPARE_FAILED')
      }
      await reply(round, stopped)
    },
    done(round: number) {
      if (round !== active) return
      active = undefined
      if (stopped) reload()
      else controller?.abort()
    },
  }
}

export function onRestoreElsewhere(prepare: Prepare): () => void {
  const participant = restoreParticipant(
    (signal) => {
      const body = document.body
      const previous = body.inert
      body.inert = true
      signal.addEventListener(
        'abort',
        () => {
          body.inert = previous
        },
        { once: true },
      )
      return prepare(signal)
    },
    (round, saved) => invoke('backup_restore_ready', { round, saved }),
    () => window.location.reload(),
  )
  const bridges = [
    bridgeEvent(
      { event: 'devot://restore-prepare', pageEvent: RESTORE_PREPARE, here: true },
      (round) => {
        if (typeof round !== 'number') return
        void participant.prepare(round).catch(() => console.warn('W_RESTORE_READY_FAILED'))
      },
    ),
    bridgeEvent({ event: 'devot://restore-done', pageEvent: RESTORE_DONE, here: true }, (round) => {
      if (typeof round === 'number') participant.done(round)
    }),
  ]
  Promise.all(bridges.map((bridge) => bridge.ready)).catch(() =>
    console.warn('W_RESTORE_LISTEN_FAILED'),
  )
  return () => {
    for (const bridge of bridges) bridge.stop()
  }
}
