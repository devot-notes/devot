import { sleep } from '../../core/sleep'
import { describe, expect, it, vi } from 'vitest'
import { importRuns } from './importRuns'
import { restorePause } from './restorePause'

function setup() {
  const imports = importRuns()
  const steps: string[] = []
  const mirror = {
    stop: vi.fn<() => Promise<void>>(async () => {
      steps.push('mirror')
    }),
    reconcile: vi.fn<() => void>(),
  }
  const notes = {
    flush: vi.fn<() => Promise<void>>(async () => {
      steps.push('flush')
    }),
    holdCompaction: vi.fn<() => Promise<void>>(async () => {
      steps.push('sweep')
    }),
    resumeCompaction: vi.fn<() => void>(),
  }
  const pause = restorePause(
    imports,
    () => mirror,
    () => notes,
  )
  return { imports, steps, mirror, notes, pause }
}

describe('restorePause', () => {
  it.each(['quit', 'restore'])('retains the other hold when %s is cancelled', async (owner) => {
    const { imports, pause } = setup()
    await pause.hold(1)
    await imports.hold()
    if (owner === 'quit') imports.resume()
    else pause.resume(1)
    const copied = vi.fn<() => void>()
    const task = imports.run(async (stopped) => {
      if (!(await stopped())) copied()
    })
    await sleep(0)
    expect(copied).not.toHaveBeenCalled()
    if (owner === 'quit') pause.resume(1)
    else imports.resume()
    await task
    expect(copied).toHaveBeenCalledOnce()
  })

  it('drains the mirror before saving and holds new imports until cancellation', async () => {
    const { imports, steps, mirror, notes, pause } = setup()
    await pause.hold(1)
    expect(steps).toEqual(['mirror', 'flush', 'sweep'])
    const copied = vi.fn<() => void>()
    const task = imports.run(async (stopped) => {
      if (!(await stopped())) copied()
    })
    pause.reconcile(42)
    expect(mirror.reconcile).not.toHaveBeenCalled()
    await expect(pause.hold(2)).rejects.toThrow('E_BACKUP_RESTORE_BUSY')
    pause.resume(2)
    await Promise.resolve()
    expect(copied).not.toHaveBeenCalled()
    pause.resume(1)
    await task
    expect(copied).toHaveBeenCalledOnce()
    expect(notes.resumeCompaction).toHaveBeenCalledOnce()
    expect(mirror.reconcile).toHaveBeenCalledOnce()
  })

  it('resumes imports and the mirror after a failed flush', async () => {
    const { imports, mirror, notes, pause } = setup()
    notes.flush.mockRejectedValueOnce(new Error('E_STORAGE_FULL'))
    await expect(pause.hold(1)).rejects.toThrow('E_BACKUP_SAVE_FAILED')
    expect(notes.holdCompaction).not.toHaveBeenCalled()
    expect(mirror.reconcile).toHaveBeenCalledOnce()
    expect(await imports.run(async (stopped) => await stopped())).toBe(false)
    await pause.hold(2)
    pause.resume(2)
  })

  it('a timeout during a mirror batch cannot pause the next round', async () => {
    const { mirror, notes, pause } = setup()
    let finish = () => {}
    const batch = new Promise<void>((resolve) => {
      finish = resolve
    })
    mirror.stop.mockReturnValueOnce(batch)
    const first = pause.hold(1)
    pause.resume(1)
    await pause.hold(2)
    finish()
    await first
    expect(notes.flush).toHaveBeenCalledOnce()
    expect(notes.holdCompaction).toHaveBeenCalledOnce()
    expect(notes.resumeCompaction).not.toHaveBeenCalled()
    pause.resume(2)
  })
})
