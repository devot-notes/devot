// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useSourceJump } from './useSourceJump'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('waits for the editor, consults storage for the saved revision and never repeats a jump', async () => {
  const row = {
    noteId: 'a',
    bodyVersion: 4,
    at: 14,
    checked: false,
    text: 'Ship',
    title: 'T',
    bookId: null,
  }
  const goToLine = vi.fn<() => void>()
  const editor = { current: { noteId: 'a', text: () => '- [ ] Ship\n- [ ] Ship', goToLine } }
  const read = vi.fn<() => Promise<{ id: string; bookId: null; bodyVersion: number }[]>>(
    async () => [{ id: 'a', bookId: null, bodyVersion: 4 }],
  )
  function Test({ loading = false, selected = 'a', target = row }) {
    useSourceJump(target, selected, loading, editor, read)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Test loading />))
  expect(read).not.toHaveBeenCalled()
  await act(async () => root.render(<Test />))
  expect(goToLine).toHaveBeenCalledWith(2, 'center')
  await act(async () => root.render(<Test selected="b" />))
  await act(async () => root.render(<Test />))
  await act(async () => root.render(<Test target={{ ...row, bodyVersion: 3 }} />))
  expect(goToLine).toHaveBeenCalledTimes(1)
  await act(async () => root.unmount())
})

it('jumps to the exact source link only while the editor replica still contains it', async () => {
  const targetId = '019a0000-0000-7000-8000-000000000000'
  const row = {
    noteId: 'a',
    bodyVersion: 4,
    bookId: null,
    targetId,
    label: '',
    at: 5,
    before: '',
    after: '',
  }
  let body = '🙌\n[ ](devot://note/' + targetId + ')'
  row.at = body.indexOf('devot:')
  const goToLine = vi.fn<() => void>()
  const editor = { current: { noteId: 'a', text: () => body, goToLine } }
  const read = async () => [{ id: 'a', bodyVersion: 4, bookId: null }]
  function Test() {
    useSourceJump({ ...row }, 'a', false, editor, read)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Test />))
  expect(goToLine).toHaveBeenCalledWith(2, 'center')
  body = 'moved' + body
  await act(async () => root.render(<Test />))
  expect(goToLine).toHaveBeenCalledTimes(1)
  await act(async () => root.unmount())
})
