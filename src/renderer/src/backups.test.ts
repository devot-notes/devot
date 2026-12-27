import { sleep } from '../../core/sleep'
import { afterEach, describe, expect, it } from 'vitest'
import { hostRequest } from './hostRequests'
import { pauseForPeer, restoreBackup, restoreParticipant } from './backups'

const global = globalThis as { window?: unknown }

function commands(log: string[], answer: () => Promise<unknown>) {
  global.window = {
    __TAURI_INTERNALS__: {
      invoke: (cmd: string) => {
        log.push(cmd)
        return answer()
      },
    },
  }
}

afterEach(() => {
  delete global.window
})

function compaction(log: string[]) {
  let finish = () => {}
  const running = new Promise<void>((resolve) => (finish = resolve))
  return {
    finish: () => finish(),
    holdForRestore: async () => {
      log.push('hold')
      await running
      log.push('held')
    },
    resumeAfterRestore: async () => void log.push('resume'),
  }
}

describe('restoreBackup', () => {
  it('replaces the database only once a running sweep has finished', async () => {
    const log: string[] = []
    commands(log, () => Promise.resolve(null))
    const sweeps = compaction(log)
    const restoring = restoreBackup('id', sweeps)
    await sleep(0)
    expect(log).toEqual(['hold'])
    sweeps.finish()
    await restoring
    expect(log).toEqual(['hold', 'held', 'backup_restore'])
  })

  it('lets sweeps start again when the restore fails', async () => {
    const log: string[] = []
    commands(log, () => Promise.reject('E_BACKUP_RESTORE_FAILED'))
    const sweeps = compaction(log)
    sweeps.finish()
    await expect(restoreBackup('id', sweeps)).rejects.toThrow('E_BACKUP_RESTORE_FAILED')
    expect(log).toEqual(['hold', 'held', 'backup_restore', 'resume'])
  })
})

describe('restore participants', () => {
  it('keeps the editor alive on failure and can retry', async () => {
    const log: string[] = []
    let fails = true
    const peer = restoreParticipant(
      async () => {
        if (fails) throw new Error('E_NOTE_SAVE_FAILED')
        return () => log.push('stop')
      },
      async (round, saved) => {
        log.push(String(round) + String(saved))
      },
      () => log.push('reload'),
    )
    await peer.prepare(1)
    peer.done(1)
    expect(log).toEqual(['1false'])
    fails = false
    await peer.prepare(2)
    peer.done(1)
    expect(log).toEqual(['1false', 'stop', '2true'])
    peer.done(2)
    expect(log.at(-1)).toBe('reload')
  })

  it('never stops a worker after a timed out prepare', async () => {
    const log: string[] = []
    const peer = restoreParticipant(
      async () => {
        await sleep(0)
        return () => log.push('stop')
      },
      async () => {
        log.push('reply')
      },
      () => log.push('reload'),
    )
    const pending = peer.prepare(3)
    peer.done(3)
    await pending
    expect(log).toEqual([])
  })
})

describe('restore and external callers', () => {
  it('drains accepted calls, refuses new ones throughout replacement and opens again on failure', async () => {
    const log: string[] = []
    const work = compaction(log)
    work.finish()
    let finish = () => {}
    const held = new Promise<void>((resolve) => {
      finish = resolve
    })
    const call = hostRequest(work, () => held)
    commands(log, async () => {
      await expect(hostRequest(work, async () => 1)).rejects.toThrow('E_STORAGE_BUSY')
      throw new Error('E_BACKUP_DAMAGED')
    })
    const restore = restoreBackup('id', work)
    await sleep(0)
    expect(log).toEqual([])
    await expect(hostRequest(work, async () => 1)).rejects.toThrow('E_STORAGE_BUSY')
    await expect(restoreBackup('other', work)).rejects.toThrow('E_BACKUP_RESTORE_BUSY')
    finish()
    await call
    await expect(restore).rejects.toThrow('E_BACKUP_DAMAGED')
    expect(log).toEqual(['hold', 'held', 'backup_restore', 'resume'])
    expect(await hostRequest(work, async () => 1)).toBe(1)
  })

  it('releases a cancelled peer while an external call is still finishing', async () => {
    const log: string[] = []
    const work = compaction(log)
    work.finish()
    const controller = new AbortController()
    const earlier = hostRequest(work, () => sleep(1))
    const holding = pauseForPeer(work, controller.signal)
    controller.abort()
    await earlier
    await holding
    expect(log).not.toContain('hold')
    expect(await hostRequest(work, async () => 2)).toBe(2)
  })
})
