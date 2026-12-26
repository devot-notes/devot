import type { BatchProposal, BatchReceipt } from '../../core/aiBatch'

export const REVIEW_WINDOW_MS = 5 * 60 * 1000
type Action = 'approve' | 'undo'
interface Entry {
  action: Action
  at: number
  receipt: BatchReceipt
}
interface Pending {
  id: string
  expires: number
  proposal: BatchProposal
}
interface Undo {
  id: string
  expires: number
  run: () => Promise<BatchReceipt>
}

const closed = () => new Error('E_AI_BATCH_CLOSED')

// Only the main window receives the review DTO. Original texts and single-use
// callbacks stay in this library's worker. No HTTP operation approves or undoes.
export function agentReviews(flush: () => Promise<void>, now: () => number = Date.now) {
  let pending: Pending | undefined
  let undo: Undo | undefined
  let busy = false
  const entries: Entry[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    clearTimeout(timer)
    const next = Math.min(pending?.expires ?? Infinity, undo?.expires ?? Infinity)
    timer = Number.isFinite(next) ? setTimeout(expire, Math.max(0, next - now())) : undefined
  }
  function expire() {
    if (pending && now() >= pending.expires) {
      pending.proposal.cancel()
      pending = undefined
    }
    if (undo && now() >= undo.expires) undo = undefined
    schedule()
  }
  const exclusive = async <T>(fn: () => Promise<T>) => {
    if (busy) throw new Error('E_AI_BATCH_BUSY')
    busy = true
    try {
      expire()
      return await fn()
    } finally {
      busy = false
      schedule()
    }
  }
  const record = (action: Action, receipt: BatchReceipt) => {
    entries.unshift({ action, receipt, at: now() })
    if (entries.length > 100) entries.pop()
    return receipt
  }
  return {
    stage: (prepare: () => Promise<BatchProposal>) =>
      exclusive(async () => {
        if (pending) throw new Error('E_AI_BATCH_BUSY')
        await flush()
        const proposal = await prepare()
        pending = { id: proposal.preview.id, expires: now() + REVIEW_WINDOW_MS, proposal }
        return proposal.preview
      }),
    preview(id: string) {
      expire()
      if (pending?.id !== id) throw closed()
      return pending.proposal.preview
    },
    cancel(id: string) {
      if (pending?.id !== id) return
      pending.proposal.cancel()
      pending = undefined
      schedule()
    },
    approve: (id: string) =>
      exclusive(async () => {
        if (pending?.id !== id) throw closed()
        await flush()
        expire()
        if (pending?.id !== id) throw closed()
        const { proposal } = pending
        pending = undefined
        const result = await proposal.approve()
        if (result.receipt.items.some((row) => row.outcome === 'applied')) {
          undo = { id, expires: now() + REVIEW_WINDOW_MS, run: result.undo }
        }
        return record('approve', result.receipt)
      }),
    undo: (id: string) =>
      exclusive(async () => {
        if (undo?.id !== id) throw closed()
        await flush()
        expire()
        if (undo?.id !== id) throw closed()
        const { run } = undo
        undo = undefined
        return record('undo', await run())
      }),
    history: () => entries.slice(),
  }
}
