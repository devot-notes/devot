import { expect, it } from 'vitest'
import { readHealth } from './libraryHealth'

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
