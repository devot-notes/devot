// @vitest-environment happy-dom
import { act } from 'react'
import { it, afterEach, expect, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../tests/support/render-hook'
import { useImageViewer } from './useImageViewer'

afterEach(unmountAll)
it('binds a viewer to its opener and rechecks library access on every action', () => {
  const appendBlock = vi.fn<() => boolean>(() => true)
  const editor = { noteId: 'n', text: () => 'doc', appendBlock }
  const ref = { current: editor }
  const hook = renderHook(
    ({ id, write }: { id: string; write: boolean }) => useImageViewer(ref, id, write),
    { props: { id: 'n', write: true } },
  )
  act(() => hook.current[1]({ pdfId: 'f' }))
  const image = hook.current[0]!
  if (!('pdfId' in image)) throw new Error('Expected PDF')
  const note = image.note!
  expect(note.read()).toBe('doc')
  expect(note.append!('doc', 'add')).toBe(true)
  hook.rerender({ id: 'n', write: false })
  expect(note.append!('doc', 'add')).toBe(false)
  hook.rerender({ id: 'other', write: true })
  expect(note.read()).toBeNull()
  expect(note.append!('doc', 'add')).toBe(false)
  hook.rerender({ id: 'n', write: true })
  ref.current = { ...editor }
  expect(note.read()).toBeNull()
  expect(note.append!('doc', 'add')).toBe(false)
  expect(appendBlock).toHaveBeenCalledTimes(1)
})
