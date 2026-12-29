// Keyed by worker proxy. A new library gets a new proxy even if the page survives.
interface Requests {
  pending: Set<Promise<unknown>>
  paused?: number
}
const byCore = new WeakMap<object, Requests>()
function requests(core: object) {
  let state = byCore.get(core)
  if (!state) {
    state = { pending: new Set() }
    byCore.set(core, state)
  }
  return state
}

export async function hostRequest<T>(core: object, run: () => Promise<T>): Promise<T> {
  const state = requests(core)
  if (state.paused !== undefined) throw new Error('E_STORAGE_BUSY')
  const pending = Promise.resolve().then(run)
  state.pending.add(pending)
  try {
    return await pending
  } finally {
    state.pending.delete(pending)
  }
}

export async function pauseRequests(core: object, ticket: number) {
  const state = requests(core)
  if (state.paused !== undefined) throw new Error('E_BACKUP_RESTORE_BUSY')
  state.paused = ticket
  await Promise.allSettled(state.pending)
  return state.paused === ticket
}

export function resumeRequests(core: object, ticket: number) {
  const state = requests(core)
  if (state.paused === ticket) delete state.paused
}
