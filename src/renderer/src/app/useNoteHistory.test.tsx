// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'
import type { Core } from '../core-client'
import { useNoteHistory } from './useNoteHistory'

vi.mock('../commands/dispatch', () => ({ useMenuEvent: () => {} }))
afterEach(unmountAll)

it('keeps the open history sheet tied to the current save of one note', async () => {
  const props = {
    core: {} as Core,
    editing: true,
    selected: 'alpha',
    inTrash: false,
    multiIds: undefined,
    title: 'Title',
    updatedAt: 10,
    books: [],
    select: async () => true,
    applyToOpenNote: () => {},
  }
  const hook = renderHook(useNoteHistory, { props })
  await act(() => hook.current.showHistory('alpha', 'before'))
  expect({ ...hook.current.sheet?.props }).toMatchObject({
    noteId: 'alpha',
    updatedAt: 10,
    mergeRevisionId: 'before',
    readOnly: false,
  })
  hook.rerender({ ...props, updatedAt: 20, editing: false })
  expect({ ...hook.current.sheet?.props }).toMatchObject({
    noteId: 'alpha',
    updatedAt: 20,
    readOnly: true,
  })
  hook.rerender({ ...props, selected: 'bravo', updatedAt: 30 })
  expect(hook.current.sheet).toBeNull()
  hook.rerender(props)
  expect(hook.current.sheet).toBeNull()
  await act(() => hook.current.showHistory('alpha'))
  expect(hook.current.sheet?.props.mergeRevisionId).toBeUndefined()
})
