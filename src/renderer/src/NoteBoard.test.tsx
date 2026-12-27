// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { NoteBoard } from './NoteBoard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

it('keeps an undo action and the wider search available when the last card stops matching', () => {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onUndo = vi.fn<() => void>()
  const onRedo = vi.fn<() => void>()
  const onSearchAll = vi.fn<() => void>()
  const render = (canUndo: boolean) =>
    act(() =>
      root.render(
        <NoteBoard
          view="saved"
          title="Current"
          notes={[]}
          tags={new Map()}
          statuses={['none', 'active']}
          empty="search"
          onCreate={undefined}
          selected={undefined}
          selection={undefined}
          onSelection={() => {}}
          onSelect={() => {}}
          onSearchAll={onSearchAll}
          canUndo={canUndo}
          canRedo={!canUndo}
          onUndo={onUndo}
          onRedo={onRedo}
        />,
      ),
    )
  render(true)
  const undo = host.querySelector<HTMLButtonElement>('button[aria-label="Undo Move"]')!
  const redo = host.querySelector<HTMLButtonElement>('button[aria-label="Redo Move"]')!
  act(() => {
    undo.click()
    redo.click()
  })
  expect(onUndo).toHaveBeenCalledOnce()
  expect(onRedo).not.toHaveBeenCalled()
  render(false)
  act(() => {
    redo.click()
    host.querySelector<HTMLButtonElement>('.list-empty button')!.click()
  })
  expect(onRedo).toHaveBeenCalledOnce()
  expect(onSearchAll).toHaveBeenCalledOnce()
})
