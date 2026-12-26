import type { SemanticStatus } from '../../core/semantic'
import { invoke } from './ipc'

interface QueueCounts {
  notes: number
  search: number
  attachments: number
  pendingSync: number
}

export async function readHealth(
  queues = () => invoke<QueueCounts>('library_health'),
  semantic = () => invoke<SemanticStatus>('semantic_status'),
) {
  const [counts, status] = await Promise.allSettled([queues(), semantic()])
  return {
    counts: counts.status === 'fulfilled' ? counts.value : undefined,
    semantic: status.status === 'fulfilled' ? status.value : { state: 'unavailable' as const },
  }
}
