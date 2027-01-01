// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../tests/support/render-hook'
import type { NoteSummary } from '../../core'
import { TEMPLATES_BOOK_ID } from '../../core/books'
import { writeClipboardText } from './clipboard'
import { useNoteActions } from './noteActions'

vi.mock('./clipboard', () => ({
  writeClipboardText: vi.fn<(text: string) => Promise<void>>(async () => {}),
}))

const licence = vi.hoisted(() => ({ editing: true }))
vi.mock('./licence', () => ({ editingAllowed: () => licence.editing }))
afterEach(() => {
  unmountAll()
  licence.editing = true
})

const note = (id: string, bookId: string | null = null) =>
  ({
    id,
    title: id,
    bookId,
    tagIds: [],
    status: 'none',
    pinned: false,
    createdAt: 0,
    updatedAt: 0,
    bodyVersion: 1,
  }) as NoteSummary
const original = [note('a', 'work'), note('b', 'work'), note('c', 'work')]

function show() {
  const putTag = vi.fn<() => Promise<void>>(async () => {})
  const move = vi.fn<() => Promise<void>>(async () => {})
  const hook = renderHook(
    (notes: NoteSummary[]) =>
      useNoteActions({
        notes,
        tree: [],
        tags: [{ id: 'review', name: 'Review', color: null }],
        move,
        putTag,
      } as unknown as Parameters<typeof useNoteActions>[0]),
    { props: original },
  )
  const pick = () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(hook.current.dialog))
    act(() => host.querySelector<HTMLElement>('[role=option]')!.click())
    act(() => root.unmount())
  }
  const start = (action: 'addTag' | 'move') =>
    act(() => {
      void hook.current.runOn(action, ['a', 'b', 'c'])
    })
  return { hook, pick, start, putTag, move }
}

it('copies the current note link and handoff instructions without granting access', async () => {
  const { hook } = show()
  hook.rerender([{ ...note('a'), title: 'Plan [A]' }, note('b', TEMPLATES_BOOK_ID)])
  await hook.current.runOn('copyAgentHandoff', ['a', 'b'])
  await hook.current.runOn('copyAgentHandoff', ['a'])
  await hook.current.runOn('copyAgentHandoff', ['b'])
  await hook.current.runOn('copyAgentHandoff', ['missing'])
  expect(writeClipboardText).toHaveBeenCalledOnce()
  const text = vi.mocked(writeClipboardText).mock.calls[0]![0]
  expect(text).toContain('[Plan \\[A\\]](devot://note/a)')
  expect(text).toContain('only with my permission')
  expect(text).toContain('grants no access')
})

it('keeps vanished rows and notes converted to templates out of a pending tag picker for good', () => {
  const { hook, pick, start, putTag } = show()
  start('addTag')
  hook.rerender([note('a'), note('b', TEMPLATES_BOOK_ID)])
  hook.rerender(original)
  pick()
  expect(putTag).toHaveBeenCalledExactlyOnceWith(['a'], 'review')
})

it('rechecks editing at commit when the picker outlives the editing entitlement', () => {
  const { pick, start, move, putTag } = show()
  start('addTag')
  licence.editing = false
  pick()
  expect(putTag).not.toHaveBeenCalled()
  licence.editing = true
  start('move')
  licence.editing = false
  pick()
  expect(move).not.toHaveBeenCalled()
})
