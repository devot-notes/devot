// @vitest-environment happy-dom
import { act, useLayoutEffect, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DeferredNoteEditor, prepareNoteEditor } from './DeferredNoteEditor'

const events = vi.hoisted(() => [] as string[])
vi.mock('../NoteEditor', () => ({
  NoteEditor: ({ noteId }: { noteId: string }) => {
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
