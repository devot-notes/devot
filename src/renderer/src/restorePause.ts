import type { MirrorRunner, NoteService } from '../../core'
import type { importRuns } from './importRuns'

/** Runs inside one worker. A timeout may release the pause while any await is pending. */
export function restorePause(
  imports: ReturnType<typeof importRuns>,
  mirror: () => Pick<MirrorRunner, 'stop' | 'reconcile'> | undefined,
  notes: () => Pick<NoteService, 'flush' | 'holdCompaction' | 'resumeCompaction'>,
) {
  let active: number | undefined
  let sweeping = false
  function resume(ticket: number) {
    if (active !== ticket) return
    active = undefined
    if (sweeping) notes().resumeCompaction()
    sweeping = false
    imports.resume('restore')
    // stop forgets the manifest generation. Reopen against the current folder setting.
    mirror()?.reconcile()
  }
  return {
    async hold(ticket: number) {
      if (active !== undefined) throw new Error('E_BACKUP_RESTORE_BUSY')
      active = ticket
      try {
        await Promise.all([imports.hold('restore'), mirror()?.stop()])
        if (active !== ticket) return
        await notes().flush()
        if (active !== ticket) return
        sweeping = true
        await notes().holdCompaction()
      } catch {
        resume(ticket)
        throw new Error('E_BACKUP_SAVE_FAILED')
      }
    },
    resume,
    reconcile(generation?: number) {
      if (active === undefined) mirror()?.reconcile(generation)
    },
  }
}
