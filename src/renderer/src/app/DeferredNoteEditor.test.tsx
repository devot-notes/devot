// @vitest-environment happy-dom
import { act, useLayoutEffect, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DeferredNoteEditor, prepareNoteEditor } from './DeferredNoteEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const events = vi.hoisted(() => [] as string[])
const mounts = vi.hoisted(() => vi.fn<(show: unknown) => void>())
const showAlertMenu = vi.hoisted(() => vi.fn<() => Promise<void>>())
vi.mock('../editor/alertMenu', () => ({ useAlertMenu: () => showAlertMenu }))
vi.mock('../NoteEditor', () => ({
  NoteEditor: ({ noteId, showAlertMenu: show }: { noteId: string; showAlertMenu?: unknown }) => {
    mounts(show)
    useLayoutEffect(() => {
      events.push('editor ' + noteId)
    }, [noteId])
    return null
  },
}))

it('shares the first editor import and mounts synchronously before the parent can release the body', async () => {
  const loading = prepareNoteEditor()
  expect(loading).toBeInstanceOf(Promise)
  expect(prepareNoteEditor()).toBe(loading)
  const direct = createRoot(document.createElement('div'))
  try {
    const props = { noteId: 'direct' } as ComponentProps<typeof DeferredNoteEditor>
    act(() => direct.render(<DeferredNoteEditor {...props} />))
    await act(async () => {
      await loading
    })
    expect(events.splice(0)).toEqual(['editor direct'])
    expect(mounts).toHaveBeenLastCalledWith(showAlertMenu)
  } finally {
    act(() => direct.unmount())
  }
  expect(prepareNoteEditor()).toBeUndefined()
  const root = createRoot(document.createElement('div'))
  function Window() {
    useLayoutEffect(() => {
      events.push('parent')
    }, [])
    const props = { noteId: 'one' } as ComponentProps<typeof DeferredNoteEditor>
    return <DeferredNoteEditor {...props} />
  }
  try {
    act(() => root.render(<Window />))
    expect(events).toEqual(['editor one', 'parent'])
  } finally {
    act(() => root.unmount())
  }
})
