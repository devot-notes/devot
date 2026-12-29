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
      [],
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

it.each(['returning to a workspace', 'replacing the core'])(
  'dismisses the current reminder after %s while reads are pending',
  async (change) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 3, 1, 9))
    const first = {
      noteId: 'a',
      at: 3,
      bookId: 'work',
      checked: false,
      bodyVersion: 1,
      title: 'Note',
      text: '@due(2026-04-01) @remind(09:00) First',
    }
    const next = { ...first, at: 50, text: '@due(2026-04-01) @remind(09:00) Next' }
    const original = {
      taskRows: vi.fn<Core['taskRows']>().mockResolvedValueOnce({ rows: [first], capped: false }),
    }
    let resume!: () => void
    const waiting = new Promise<void>((resolve) => {
      resume = resolve
    })
    const host = document.createElement('div')
    const root = createRoot(host)
    const render = (core: Pick<Core, 'taskRows'>, bookId: string) =>
      act(async () => root.render(<TaskReminders core={core} bookId={bookId} onShow={() => {}} />))
    try {
      await render(original, 'work')
      expect(host.textContent).toContain('First')
      const returning = change === 'returning to a workspace'
      if (returning) {
        original.taskRows.mockImplementationOnce(async () => {
          await waiting
          return { rows: [], capped: false }
        })
        await render(original, 'home')
      }
      const current = returning ? original : { taskRows: vi.fn<Core['taskRows']>() }
      current.taskRows
        .mockImplementationOnce(async () => {
          await waiting
          return { rows: [first], capped: true }
        })
        .mockResolvedValueOnce({ rows: [next], capped: false })
      await render(current, 'work')
      expect(host.textContent).toBe('')
      await act(async () => resume())
      expect(host.textContent).toContain('First')
      await act(async () => host.querySelectorAll('button')[1]!.click())
      expect(host.textContent).toContain('Next')
      expect(current.taskRows).toHaveBeenLastCalledWith(
        'todo',
        { bookId: 'work', filter: null },
        undefined,
        'reminders',
        ['a:3:' + first.text],
      )
      await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}))
      expect(host.textContent).toContain('Next')
    } finally {
      act(() => root.unmount())
      vi.useRealTimers()
    }
  },
)

it('loads the next capped page only once the first one is dismissed and respects its due time', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 3, 1, 9, 0, 0))
  const row = (at: number, minute: string, label: string) => ({
    noteId: 'a',
    at,
    bookId: 'work',
    checked: false,
    bodyVersion: 1,
    title: 'Note',
    text: '@due(2026-04-01) @remind(09:' + minute + ') ' + label,
  })
  const first = row(3, '00', 'First')
  const second = row(50, '00', 'Second')
  const later = row(100, '01', 'Later')
  const taskRows = vi
    .fn<Core['taskRows']>()
    .mockResolvedValueOnce({ rows: [first, second], capped: true })
    .mockResolvedValue({ rows: [later], capped: false })
  const host = document.createElement('div')
  const root = createRoot(host)
  const dismiss = () => act(async () => host.querySelectorAll('button')[1]!.click())
  const tick = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms).then(() => {}))
  try {
    await act(async () =>
      root.render(<TaskReminders core={{ taskRows }} bookId="work" onShow={vi.fn<() => void>()} />),
    )
    expect(host.textContent).toContain('First')
    await dismiss()
    expect(host.textContent).toContain('Second')
    expect(taskRows).toHaveBeenCalledTimes(1)
    await dismiss()
    expect(taskRows).toHaveBeenCalledTimes(2)
    expect(taskRows).toHaveBeenLastCalledWith(
      'todo',
      { bookId: 'work', filter: null },
      undefined,
      'reminders',
      ['a:3:' + first.text, 'a:50:' + second.text],
    )
    expect(host.textContent).not.toContain('Later')
    await tick(60000)
    expect(host.textContent).toContain('Later')
    await dismiss()
    await tick(60000)
    expect(host.textContent).toBe('')
    expect(taskRows).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('focus'))
    await tick(1200)
    expect(host.textContent).toBe('')
    expect(taskRows).toHaveBeenCalledTimes(3)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})

it('retries a failed continuation on the next clock tick without looping or repeating the first notice', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 3, 1, 9, 0, 0))
  const first = {
    noteId: 'a',
    at: 3,
    bookId: 'work',
    checked: false,
    bodyVersion: 1,
    title: 'Note',
    text: '@due(2026-04-01) @remind(09:00) First',
  }
  const next = { ...first, at: 50, text: '@due(2026-04-01) @remind(09:00) Next' }
  const taskRows = vi
    .fn<Core['taskRows']>()
    .mockResolvedValueOnce({ rows: [first], capped: true })
    .mockRejectedValueOnce(new Error('E_STORAGE_BUSY'))
    .mockResolvedValue({ rows: [next], capped: false })
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(<TaskReminders core={{ taskRows }} bookId="work" onShow={() => {}} />),
    )
    expect(host.textContent).toContain('First')
    await act(async () => host.querySelectorAll('button')[1]!.click())
    expect(host.textContent).toBe('')
    expect(taskRows).toHaveBeenCalledTimes(2)
    await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}))
    expect(host.textContent).toContain('Next')
    expect(taskRows).toHaveBeenCalledTimes(3)
    expect(taskRows.mock.calls[2]).toEqual(taskRows.mock.calls[1])
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})
