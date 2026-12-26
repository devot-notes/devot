import { sleep } from '../../core/sleep'
import { afterEach, describe, expect, it } from 'vitest'
import { restoreBackup, restoreParticipant } from './backups'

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
    hold: async () => {
      log.push('hold')
      await running
      log.push('held')
    },
    resume: () => void log.push('resume'),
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
