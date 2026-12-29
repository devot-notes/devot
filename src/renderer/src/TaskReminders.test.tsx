// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { TaskReminders } from './TaskReminders'
import type { Core } from './core-client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
it('alerts only at the local time and clears the notice on workspace switch', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 3, 1, 8, 59, 45))
  const row = {
    noteId: 'a',
    at: 3,
    bookId: 'work',
    checked: false,
    bodyVersion: 1,
    title: 'Note',
    text: '@due(2026-04-01) @remind(09:00) Review',
  }
  const taskRows = vi
    .fn<Core['taskRows']>()
    .mockResolvedValueOnce({ rows: [row], capped: false })
    .mockResolvedValue({ rows: [], capped: false })
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (bookId: string) =>
    act(async () =>
      root.render(
        <TaskReminders core={{ taskRows }} bookId={bookId} onShow={vi.fn<() => void>()} />,
      ),
    )
  try {
    await render('work')
    expect(taskRows).toHaveBeenCalledWith(
      'todo',
      { bookId: 'work', filter: null },
      undefined,
      'reminders',
    )
    expect(host.textContent).not.toContain('Review')
    await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}))
    expect(host.textContent).toContain('Review')
    await act(async () => host.querySelectorAll('button')[1]!.click())
    await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}))
    expect(host.textContent).not.toContain('Review')
    await render('home')
    expect(host.textContent).not.toContain('Review')
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})
