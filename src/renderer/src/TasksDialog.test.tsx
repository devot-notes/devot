// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { Core } from './core-client'
import { NOTES_LOADED } from './externalChanges'
import { TasksDialog } from './TasksDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const row = {
  noteId: 'a',
  title: 'Today',
  bookId: 'work',
  bodyVersion: 3,
  at: 3,
  checked: false,
  text: 'Ship',
}
const done = { ...row, checked: true, text: 'Review' }
const host = document.createElement('div')
document.body.append(host)
const root = createRoot(host)
afterEach(() => act(() => root.render(null)))

it('shows the active workspace, discards stale loads and opens the exact task after a live refresh', async () => {
  type Result = Awaited<ReturnType<Core['taskRows']>>
  let finish!: (result: Result) => void
  const late = new Promise<Result>((resolve) => {
    finish = resolve
  })
  const taskRows = vi
    .fn<Core['taskRows']>()
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce({ rows: [done], capped: true })
    .mockResolvedValueOnce({ rows: [{ ...done, at: 50 }], capped: false })
  const open = vi.fn<() => void>()
  await act(async () =>
    root.render(
      <TasksDialog
        core={{ taskRows }}
        workspace={{ id: 'work', name: 'Work' }}
        onOpen={open}
        onClose={vi.fn<() => void>()}
      />,
    ),
  )
  expect(taskRows).toHaveBeenCalledWith('todo', { bookId: 'work', filter: null })
  expect(host.textContent).toContain('Work')
  const select = host.querySelector('select')!
  await act(async () => {
    select.value = 'done'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(taskRows).toHaveBeenLastCalledWith('done', { bookId: 'work', filter: null })
  await act(async () => finish({ rows: [row], capped: false }))
  expect(host.textContent).not.toContain('Ship')
  expect(host.textContent).toContain('Review')
  expect(host.textContent).toContain('200')
  await act(async () => {
    window.dispatchEvent(new Event(NOTES_LOADED))
  })
  expect(host.textContent).not.toContain('200')
  await act(async () => {
    host.querySelector<HTMLButtonElement>('li button')!.click()
  })
  expect(open).toHaveBeenCalledWith({ ...done, at: 50 })
})

it('discards old workspace rows and can retry after a read failure', async () => {
  const taskRows = vi
    .fn<Core['taskRows']>()
    .mockResolvedValueOnce({ rows: [row], capped: false })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ rows: [], capped: false })
  const render = (id: string) =>
    root.render(
      <TasksDialog
        core={{ taskRows }}
        workspace={{ id, name: id }}
        onOpen={vi.fn<() => void>()}
        onClose={vi.fn<() => void>()}
      />,
    )
  await act(async () => render('work'))
  expect(host.textContent).toContain('Ship')
  await act(async () => render('home'))
  expect(host.textContent).not.toContain('Ship')
  expect(host.querySelector('[role="alert"]')).toBeTruthy()
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
  })
  expect(host.querySelector('[role="status"]')?.textContent).toContain('No matching tasks')
})

it('keeps one tab stop, focus and scroll container through a refresh without opening stale results', async () => {
  const rows = [row, { ...row, at: 17 }, { ...row, at: 22 }]
  type Page = Awaited<ReturnType<Core['taskRows']>>
  let finish!: (result: Page) => void
  const pending = new Promise<Page>((resolve) => {
    finish = resolve
  })
  const taskRows = vi
    .fn<Core['taskRows']>()
    .mockResolvedValueOnce({ rows, capped: false })
    .mockReturnValueOnce(pending)
  const open = vi.fn<() => void>()
  await act(async () =>
    root.render(
      <TasksDialog core={{ taskRows }} workspace={undefined} onOpen={open} onClose={() => {}} />,
    ),
  )
  const list = host.querySelector('ul')!
  const buttons = Array.from(list.querySelectorAll('button'))
  const press = async (key: string, metaKey = false) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, metaKey, bubbles: true }),
      )
    })
  await act(async () => buttons[0]!.focus())
  await press('End')
  expect(document.activeElement).toBe(buttons[2])
  await press('ArrowUp')
  await press('Home', true)
  expect(document.activeElement).toBe(buttons[1])
  expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1])
  await act(async () => {
    window.dispatchEvent(new Event(NOTES_LOADED))
  })
  expect(host.querySelector('ul')).toBe(list)
  expect(list.getAttribute('aria-busy')).toBe('true')
  buttons[1]!.click()
  expect(open).not.toHaveBeenCalled()
  await act(async () => finish({ rows: rows.slice(1), capped: false }))
  expect(document.activeElement).toBe(buttons[1])
  buttons[1]!.click()
  expect(open).toHaveBeenCalledWith(rows[1])
})

it('debounces task text, prevents stale picks, handles composition and resets the field with Escape', async () => {
  vi.useFakeTimers()
  try {
    const taskRows = vi.fn<Core['taskRows']>().mockResolvedValue({ rows: [row], capped: false })
    const open = vi.fn<() => void>()
    await act(async () =>
      root.render(
        <TasksDialog core={{ taskRows }} workspace={undefined} onOpen={open} onClose={() => {}} />,
      ),
    )
    const input = host.querySelector<HTMLInputElement>('input[type=search]')!
    expect(input).toBeTruthy()
    const type = async (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    const press = async (key: string, isComposing = false) =>
      act(async () => {
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing }),
        )
      })
    await type('s')
    await type(' Ship ')
    await press('Enter')
    expect(open).not.toHaveBeenCalled()
    expect(taskRows).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(taskRows).toHaveBeenCalledTimes(2)
    expect(taskRows).toHaveBeenLastCalledWith('todo', undefined, 'Ship')
    expect(host.querySelector('mark')?.textContent).toBe('Ship')
    await press('Enter', true)
    expect(open).not.toHaveBeenCalled()
    await press('Enter')
    expect(open).toHaveBeenCalledExactlyOnceWith(row)
    await press('Escape')
    expect(input.value).toBe('')
    expect(taskRows).toHaveBeenLastCalledWith('todo', undefined)
  } finally {
    vi.useRealTimers()
  }
})

it('edits in place, applies the replica delta and shows a recoverable conflict', async () => {
  const taskRows = vi.fn<Core['taskRows']>().mockResolvedValue({ rows: [row], capped: false })
  const delta = new Uint8Array([5])
  const editTask = vi
    .fn<Core['editTask']>()
    .mockResolvedValueOnce(delta)
    .mockRejectedValueOnce(new Error('E_TASK_CHANGED'))
  const apply = vi.fn<(id: string, update: Uint8Array) => void>()
  const refresh = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  await act(async () =>
    root.render(
      <TasksDialog
        core={{ taskRows, editTask }}
        editing
        applyToOpenNote={apply}
        onRefresh={refresh}
        workspace={undefined}
        onOpen={vi.fn<() => void>()}
        onClose={vi.fn<() => void>()}
      />,
    ),
  )
  const toggle = () => host.querySelector<HTMLButtonElement>('[role=checkbox]')!.click()
  await act(async () => toggle())
  expect(editTask).toHaveBeenCalledWith(row, 'toggle')
  expect(apply).toHaveBeenCalledWith(row.noteId, delta)
  expect(refresh).toHaveBeenCalledTimes(1)
  await act(async () => toggle())
  expect(host.querySelector('[role=alert]')).toBeTruthy()
  expect(apply).toHaveBeenCalledTimes(1)
})

it('submits an inline schedule and returns focus to the source row', async () => {
  const taskRows = vi.fn<Core['taskRows']>().mockResolvedValue({ rows: [row], capped: false })
  const editTask = vi.fn<Core['editTask']>().mockResolvedValue(new Uint8Array([1]))
  await act(async () =>
    root.render(
      <TasksDialog
        core={{ taskRows, editTask }}
        editing
        applyToOpenNote={() => {}}
        workspace={undefined}
        onOpen={() => {}}
        onClose={() => {}}
      />,
    ),
  )
  await act(async () => host.querySelector<HTMLButtonElement>('li button[aria-expanded]')!.click())
  const form = host.querySelector('form')!
  const repeat = form.querySelector('select')!
  await act(async () => {
    repeat.value = 'daily'
    repeat.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const due = form.querySelector<HTMLInputElement>('input[type=date]')!.value
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(editTask).toHaveBeenCalledWith(row, { due, repeat: 'daily', remind: undefined })
  expect(document.activeElement).toBe(host.querySelector('[data-sheet-row]'))
})
