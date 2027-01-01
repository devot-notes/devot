// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { reportMcpActivity } from '../mcpActivity'
import { McpNoteActivity } from './McpNoteActivity'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('shows only the current note, keeps the last call briefly and drops activity on switch', (ctx) => {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const root = createRoot(host)
  ctx.onTestFinished(() => {
    act(() => root.unmount())
    vi.useRealTimers()
  })
  const note = '01890a5d-ac96-774b-bcce-b302099a8057'
  const other = '01890a5d-ac96-774b-bcce-b302099a8058'
  const history = vi.fn<() => void>()
  const show = (id: string) =>
    act(() => root.render(<McpNoteActivity key={id} noteId={id} history={history} />))
  const report = (id: string, op: 'notes.read' | 'notes.update') =>
    act(() =>
      reportMcpActivity(
        { note: id, op, args: {}, client: { name: 'Codex', session: 'abcdefghijk' } },
        { id },
      ),
    )
  show(note)
  report(other, 'notes.read')
  expect(host.textContent).toBe('')
  report(note, 'notes.read')
  expect(host.textContent).toContain('Codex')
  act(() => {
    vi.advanceTimersByTime(4000)
  })
  report(note, 'notes.update')
  act(() => {
    vi.advanceTimersByTime(2500)
  })
  host.querySelector('button')!.click()
  expect(history).toHaveBeenCalledOnce()
  act(() => {
    vi.advanceTimersByTime(4000)
  })
  expect(host.textContent).toBe('')
  report(note, 'notes.read')
  show(other)
  expect(host.textContent).toBe('')
})
