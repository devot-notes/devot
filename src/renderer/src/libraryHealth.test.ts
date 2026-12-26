import { expect, it, vi } from 'vitest'
import { SYNC_OFF } from './sync'
import { readHealth, syncHealth } from './libraryHealth'

const counts = { notes: 12, search: 2, attachments: 1, pendingSync: 0 }
it('keeps queue counts when semantic indexing is unavailable', async () => {
  const health = await readHealth(
    async () => counts,
    async () => {
      throw new Error('E_UNAVAILABLE')
    },
  )
  expect(health).toEqual({ counts, semantic: { state: 'unavailable' } })
})
it('does not turn missing database counts into a healthy empty library', async () => {
  const health = await readHealth(
    async () => {
      throw new Error('E_BUSY')
    },
    async () => ({ state: 'locked' }),
  )
  expect(health.counts).toBeUndefined()
  expect(health.semantic.state).toBe('locked')
})

it('distinguishes offline, omitted and pending work from a fully synced library', () => {
  const idle = {
    ...SYNC_OFF,
    enabled: true,
    status: { ...SYNC_OFF.status, state: 'idle' as const },
  }
  expect(syncHealth(SYNC_OFF, 12)).toEqual({ state: 'off' })
  expect(syncHealth(idle, undefined)).toEqual({ state: 'unavailable' })
  expect(syncHealth(idle, 0)).toEqual({ state: 'idle' })
  expect(syncHealth(idle, 12)).toEqual({ state: 'pending', count: 12 })
  expect(syncHealth({ ...idle, status: { ...idle.status, skipped: 1, tooLarge: 2 } }, 0)).toEqual({
    state: 'attention',
  })
  expect(syncHealth({ ...idle, status: { ...idle.status, state: 'offline' } }, 4)).toEqual({
    state: 'offline',
  })
})

it('bounds a stalled save probe and tolerates a synchronous service failure', async () => {
  vi.useFakeTimers()
  try {
    const result = readHealth(
      async () => counts,
      () => {
        throw new Error('E_LOCKED')
      },
      () => new Promise<number>(() => {}),
    )
    await vi.advanceTimersByTimeAsync(2500)
    expect(await result).toEqual({
      counts,
      pendingSaves: undefined,
      semantic: { state: 'unavailable' },
    })
  } finally {
    vi.useRealTimers()
  }
})
