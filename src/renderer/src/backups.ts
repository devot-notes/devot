// Local backups (see src-tauri/src/backups.rs). The menu and the background
// thread reach the page as Tauri events; App re-sends them as these window
// events, which the UI tests can send too.
import { pauseRequests, resumeRequests } from './hostRequests'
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

export interface RestoreWork {
  holdForRestore(ticket: number): Promise<void>
  resumeAfterRestore(ticket: number): Promise<void>
}

// Local to a page, so an initiating restore and a peer request cannot release each other.
let nextTicket = 0

async function pause(work: RestoreWork, ticket: number) {
  if (!(await pauseRequests(work, ticket))) return
  try {
    await work.holdForRestore(ticket)
  } catch (error) {
    resumeRequests(work, ticket)
    throw error
  }
}

async function resume(work: RestoreWork, ticket: number) {
  try {
    await work.resumeAfterRestore(ticket)
  } finally {
    resumeRequests(work, ticket)
  }
}

export async function pauseForPeer(work: RestoreWork, signal: AbortSignal) {
  if (signal.aborted) return
  const ticket = ++nextTicket
  signal.addEventListener(
    'abort',
    () => {
      void resume(work, ticket).catch(() => console.warn('W_RESTORE_RESUME_FAILED'))
    },
    { once: true },
  )
  await pause(work, ticket)
}

/** On success a fresh worker starts from the replacement database. */
export async function restoreBackup(id: string, work?: RestoreWork) {
  const ticket = ++nextTicket
  if (work) await pause(work, ticket)
  try {
    await invoke<null>('backup_restore', { id })
  } catch (error) {
    if (work) await resume(work, ticket)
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
