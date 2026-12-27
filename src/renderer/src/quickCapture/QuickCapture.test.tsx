// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { mockTauri } from '../../../../tests/support/tauri-events'
import { readDraft, writeDraft, clearDraft } from './draft'
import { QuickCapture } from './QuickCapture'
import type { Prefill } from './prefill'

vi.hoisted(() => {
  vi.stubGlobal('DEVOT_UI_TEST', false)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
vi.mock('../licence', async (original) => ({
  ...(await original<typeof import('../licence')>()),
  useEditing: () => true,
  startLicence: () => {},
}))

it.each([true, false])('keeps late clips when saving a capture (saved: %s)', async (saved) => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let send!: (batch: Prefill[]) => void
  const delayed = new Promise<Prefill[]>((resolve) => {
    send = resolve
  })
  let finish!: () => void
  const saving = new Promise<void>((resolve, reject) => {
    finish = () => (saved ? resolve() : reject(new Error('E_QUICK_CAPTURE_FAILED')))
  })
  const replies = [delayed, [{ title: 'Third', body: 'last' }]]
  const ipc = mockTauri((cmd) => {
    if (cmd === 'quick_capture_prefill_take') return replies.shift() ?? []
    if (cmd === 'quick_capture_save') return saving
    return null
  })
  try {
    const draft = { title: 'First', body: 'typed', bookId: null, tags: ['work'] }
    writeDraft(draft)
    await act(async () =>
      root.render(
        <StrictMode>
          <QuickCapture />
        </StrictMode>,
      ),
    )
    await vi.waitFor(() => expect(ipc.invoked).toContain('quick_capture_prefill_take'))
    const body = host.querySelector('textarea')!
    await act(async () => {
      body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
      )
    })
    expect(ipc.calls.filter(([cmd]) => cmd === 'quick_capture_save')).toEqual([
      ['quick_capture_save', { capture: draft }],
    ])
    await act(async () => {
      send([{ title: 'Second', body: 'late' }])
      ipc.emit('devot://quick-capture-prefill')
    })
    expect(body.readOnly).toBe(true)
    expect(body.value).toBe('typed')
    await act(async () => finish())
    const expected = saved
      ? { title: 'Second', body: 'late\n\nThird\nlast', bookId: null }
      : { ...draft, body: 'typed\n\nSecond\nlate\n\nThird\nlast' }
    expect(body.readOnly).toBe(false)
    expect(body.value).toBe(expected.body)
    expect(readDraft()).toEqual(expected)
    expect(ipc.invoked).not.toContain('quick_capture_close')
    expect(ipc.invoked.filter((cmd) => cmd === 'quick_capture_save')).toHaveLength(1)
  } finally {
    act(() => root.unmount())
    host.remove()
    clearDraft()
    warn.mockRestore()
    ipc.clear()
  }
})
