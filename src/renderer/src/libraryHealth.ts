import type { SemanticStatus } from '../../core/semantic'
import type { SyncSnapshot, SyncStateName } from './sync'
import { invoke } from './ipc'

interface QueueCounts {
  notes: number
  search: number
  attachments: number
  pendingSync: number
}

export const retryAttachmentText = () => invoke<number>('retry_attachment_text')

// A stalled worker must not hide results from the other services.
async function probe<T>(read: () => Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      read(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 2500)
      }),
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

export async function readHealth(
  queues = () => invoke<QueueCounts>('library_health'),
  semantic = () => invoke<SemanticStatus>('semantic_status'),
  pending?: () => Promise<number>,
) {
  const [counts, status, pendingSaves] = await Promise.all([
    probe(queues),
    probe(semantic),
    pending && probe(pending),
  ])
  return { counts, pendingSaves, semantic: status ?? { state: 'unavailable' as const } }
}

type SyncHealth =
  | { state: SyncStateName | 'attention' | 'unavailable' }
  | { state: 'pending'; count: number }
export function syncHealth(
  { enabled, status }: SyncSnapshot,
  pending: number | undefined,
): SyncHealth {
  if (!enabled) return { state: 'off' }
  if (status.state !== 'idle') return { state: status.state }
  if (status.skipped || status.tooLarge || status.unsyncedFiles?.count)
    return { state: 'attention' }
  if (pending === undefined) return { state: 'unavailable' }
  return pending ? { state: 'pending', count: pending } : { state: 'idle' }
}
