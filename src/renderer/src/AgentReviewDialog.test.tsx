// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import type { BatchProposal, BatchReceipt } from '../../core/aiBatch'
import { AgentReviewDialog } from './AgentReviewDialog'
import { DB_CHANGED } from './externalChanges'
import { pauseRequests, resumeRequests } from './hostRequests'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const actor = { kind: 'mcp' as const, name: 'Test author', process: 'p', session: 's' }
const preview: BatchProposal['preview'] = {
  id: 'one',
  actor,
  items: ['a', 'b'].map((id) => ({
    id,
    bookId: 'work',
    bookName: 'Work',
    title: 'Note ' + id,
    bodyVersion: 3,
    diff: [
      { kind: 'removed', text: 'Before ' + id },
      { kind: 'added', text: 'After ' + id },
    ],
  })),
}
const receipt: BatchReceipt = {
  id: 'one',
  actor,
  items: [
    { id: 'a', bookId: 'work', before: 3, after: 4, outcome: 'applied' },
    { id: 'b', bookId: 'work', before: 3, outcome: 'conflict' },
  ],
}

it('opens on cancel, shows the source diff, honors restore and read-only fences and reloads only written notes', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const approveAgentBatch = vi.fn<() => Promise<BatchReceipt>>().mockResolvedValue(receipt)
  const undoAgentBatch = vi.fn<() => Promise<BatchReceipt>>().mockResolvedValue({
    ...receipt,
    items: [{ id: 'a', bookId: 'work', before: 4, after: 5, outcome: 'undone' }],
  })
  const core = { approveAgentBatch, undoAgentBatch }
  const close = vi.fn<() => void>()
  const changed = vi.fn<(ev: Event) => void>()
  window.addEventListener(DB_CHANGED, changed)
  const render = (editing: boolean) =>
    root.render(
      <AgentReviewDialog preview={preview} core={core} editing={editing} onClose={close} />,
    )
  const click = async (label: string) =>
    act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((btn) => btn.textContent === label)!
        .click()
    })
  try {
    await act(async () => render(false))
    expect(document.activeElement?.textContent).toBe('Cancel')
    expect(host.textContent).toContain('Test author')
    expect(host.querySelector('del')?.textContent).toBe('Before a')
    expect(host.querySelector('ins')?.textContent).toBe('After a')
    await click('Approve edits')
    expect(approveAgentBatch).not.toHaveBeenCalled()
    await act(async () => render(true))
    await pauseRequests(core, 1)
    await click('Approve edits')
    expect(approveAgentBatch).not.toHaveBeenCalled()
    expect(host.querySelector('[role=alert]')).toBeTruthy()
    resumeRequests(core, 1)
    host.querySelector<HTMLButtonElement>('.confirm-actions button:last-child')!.focus()
    await click('Approve edits')
    expect(approveAgentBatch).toHaveBeenCalledWith('one')
    expect(document.activeElement?.textContent).toBe('Close')
    expect(host.textContent).toContain('Changed since review')
    expect((changed.mock.calls[0]![0] as CustomEvent).detail.notes).toEqual(['a'])
    await click('Undo edits')
    expect(undoAgentBatch).toHaveBeenCalledWith('one')
    expect(changed).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Undone')
    await click('Close')
    expect(close).toHaveBeenCalledOnce()
  } finally {
    window.removeEventListener(DB_CHANGED, changed)
    await act(async () => root.unmount())
    host.remove()
  }
})

it('distinguishes duplicate titles by notebook and dismisses idle previews without approving', async () => {
  vi.useFakeTimers()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const close = vi.fn<() => void>()
  const approve = vi.fn<() => Promise<BatchReceipt>>()
  const data = {
    ...preview,
    items: preview.items.map((item, i) => ({
      ...item,
      title: 'Draft',
      bookName: i ? 'Archive' : 'Work',
    })),
  }
  try {
    await act(async () =>
      root.render(
        <AgentReviewDialog
          core={{ approveAgentBatch: approve, undoAgentBatch: approve }}
          preview={data}
          editing
          onClose={close}
        />,
      ),
    )
    expect(host.textContent).toContain('Archive')
    const select = host.querySelector('select')!
    await act(async () => {
      select.value = '1'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(host.querySelector('ins')?.textContent).toBe('After b')
    await act(async () => {
      vi.advanceTimersByTime(300000)
    })
    expect(close).toHaveBeenCalledOnce()
    expect(approve).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
  }
})
