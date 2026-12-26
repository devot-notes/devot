import { expect, it, vi } from 'vitest'
import { agentReviews } from './agentReviews'
import type { BatchProposal, BatchReceipt } from '../../core/aiBatch'

function setup() {
  let time = 1000
  const flush = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const reviews = agentReviews(flush, () => time)
  const receipt: BatchReceipt = {
    id: 'one',
    actor: { kind: 'mcp', name: 'Test', session: 's', process: 'p' },
    items: [
      { id: 'note', before: 3, after: 4, bookId: 'book', outcome: 'applied', writeId: 'write' },
    ],
  }
  const undo = vi.fn<() => Promise<BatchReceipt>>().mockResolvedValue({
    ...receipt,
    items: [{ id: 'note', before: 4, after: 5, bookId: 'book', outcome: 'undone' }],
  })
  const approve = vi.fn<BatchProposal['approve']>().mockResolvedValue({ receipt, undo })
  const cancel = vi.fn<() => void>()
  const preview: BatchProposal['preview'] = {
    id: receipt.id,
    actor: receipt.actor,
    items: [
      {
        id: 'note',
        bookId: 'book',
        bookName: 'Work',
        title: 'Private title',
        bodyVersion: 3,
        diff: [{ kind: 'added', text: 'secret' }],
      },
    ],
  }
  const prepare = vi
    .fn<() => Promise<BatchProposal>>()
    .mockResolvedValue({ preview, approve, cancel })
  return {
    reviews,
    flush,
    prepare,
    approve,
    cancel,
    undo,
    preview,
    expire: () => {
      time += 3600000
    },
  }
}
it('isolates pending callbacks from the transport and flushes edits at each write boundary', async () => {
  const { reviews, flush, prepare, approve, undo, preview } = setup()
  expect(await reviews.stage(prepare)).toEqual(preview)
  expect(approve).not.toHaveBeenCalled()
  await expect(reviews.approve('another')).rejects.toThrow('E_AI_BATCH_CLOSED')
  const request = reviews.approve('one')
  await expect(reviews.approve('one')).rejects.toThrow('E_AI_BATCH_BUSY')
  expect((await request).items[0]!.outcome).toBe('applied')
  expect(approve).toHaveBeenCalledTimes(1)
  expect((await reviews.undo('one')).items[0]!.outcome).toBe('undone')
  expect(undo).toHaveBeenCalledTimes(1)
  expect(flush).toHaveBeenCalledTimes(3)
  await expect(reviews.undo('one')).rejects.toThrow('E_AI_BATCH_CLOSED')
  expect(reviews.history().map((r) => r.action)).toEqual(['undo', 'approve'])
  expect(JSON.stringify(reviews.history())).not.toMatch(/Private title|secret/)
})
it('refuses replacement during review, cancellation and expired actions', async () => {
  const { reviews, prepare, cancel, approve, expire } = setup()
  const pending = reviews.stage(prepare)
  await expect(reviews.stage(prepare)).rejects.toThrow('E_AI_BATCH_BUSY')
  await pending
  await expect(reviews.stage(prepare)).rejects.toThrow('E_AI_BATCH_BUSY')
  reviews.cancel('one')
  expect(cancel).toHaveBeenCalledOnce()
  await expect(reviews.approve('one')).rejects.toThrow('E_AI_BATCH_CLOSED')
  await reviews.stage(prepare)
  expire()
  await expect(reviews.approve('one')).rejects.toThrow('E_AI_BATCH_CLOSED')
  expect(approve).not.toHaveBeenCalled()
})
it('a failed save blocks approval and undo without consuming the request', async () => {
  const { reviews, flush, prepare, approve, undo } = setup()
  await reviews.stage(prepare)
  flush.mockRejectedValueOnce(new Error('E_NOTE_SAVE_FAILED'))
  await expect(reviews.approve('one')).rejects.toThrow('E_NOTE_SAVE_FAILED')
  expect(approve).not.toHaveBeenCalled()
  await reviews.approve('one')
  flush.mockRejectedValueOnce(new Error('E_NOTE_SAVE_FAILED'))
  await expect(reviews.undo('one')).rejects.toThrow('E_NOTE_SAVE_FAILED')
  expect(undo).not.toHaveBeenCalled()
  await reviews.undo('one')
  expect(undo).toHaveBeenCalledOnce()
})
it('rechecks expiration after waiting for the editor to save', async () => {
  const { reviews, flush, prepare, approve, expire } = setup()
  await reviews.stage(prepare)
  flush.mockImplementationOnce(async () => expire())
  await expect(reviews.approve('one')).rejects.toThrow('E_AI_BATCH_CLOSED')
  expect(approve).not.toHaveBeenCalled()
})

it('honors cancellation during the flush and bounds worker history without keeping older undo hooks', async () => {
  const { reviews, flush, prepare, approve, undo, expire } = setup()
  await reviews.stage(prepare)
  flush.mockImplementationOnce(async () => reviews.cancel('one'))
  await expect(reviews.approve('one')).rejects.toThrow('E_AI_BATCH_CLOSED')
  expect(approve).not.toHaveBeenCalled()
  for (let i = 0; i < 101; i++) {
    await reviews.stage(prepare)
    await reviews.approve('one')
  }
  expect(reviews.history()).toHaveLength(100)
  expire()
  await expect(reviews.undo('one')).rejects.toThrow('E_AI_BATCH_CLOSED')
  expect(undo).not.toHaveBeenCalled()
})

it('releases idle previews and keeps one expiry timer even under repeated cancellations', async () => {
  vi.useFakeTimers()
  try {
    const { reviews, prepare, cancel, expire } = setup()
    await reviews.stage(prepare)
    reviews.cancel('one')
    await reviews.stage(prepare)
    expect(vi.getTimerCount()).toBe(1)
    expire()
    vi.advanceTimersByTime(300000)
    expect(cancel).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
