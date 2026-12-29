// @vitest-environment happy-dom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { TagRecord } from '../../core'
import type { BookNode } from '../../core/books'
import { MoveNoteDialog } from './MoveNoteDialog'
import { TagPickDialog, type TagPick } from './TagPickDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const input = () => host.querySelector<HTMLInputElement>('input')!
  return {
    render: (node: ReactElement) => act(() => root.render(node)),
    key: (key: string) =>
      act(() => {
        input().dispatchEvent(
          new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true }),
        )
      }),
    type: (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input(),
          text,
        )
        input().dispatchEvent(new Event('input', { bubbles: true }))
      }),
    current: () => host.querySelector<HTMLElement>('[role=option][aria-selected=true]'),
    row: (index: number) => host.querySelectorAll<HTMLElement>('[role=option]')[index]!,
  }
}

const tag = (id: string, name = id) => ({ id, name, color: null }) as TagRecord
const book = (id: string) =>
  ({
    id,
    name: id,
    depth: 0,
    children: [],
    parentId: null,
    aiAccess: false,
    icon: null,
    iconColor: null,
  }) as BookNode

it('previews the affected counts per tag ID, including duplicate names and new tags', () => {
  const { render, row, type } = mount()
  const onPick = vi.fn<(pick: TagPick) => void>()
  render(
    <TagPickDialog
      mode="add"
      tags={[tag('a', 'Review'), tag('b', 'Review')]}
      count={3}
      counts={
        new Map([
          ['a', 3],
          ['b', 1],
        ])
      }
      onPick={onPick}
      onCancel={() => {}}
    />,
  )
  expect(row(0).getAttribute('aria-disabled')).toBe('true')
  expect(row(1).getAttribute('aria-description')).toBe('Add to 2 notes')
  act(() => row(0).click())
  expect(onPick).not.toHaveBeenCalled()
  act(() => row(1).click())
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ tagId: 'b', name: 'Review' })
  type('Inbox')
  expect(row(0).getAttribute('aria-description')).toBe('Add to 3 notes')
})

it('keeps a chosen tag by ID through reordering and never substitutes another tag after deletion', () => {
  const { render, key, current } = mount()
  const onPick = vi.fn<(pick: TagPick) => void>()
  const show = (tags: TagRecord[]) =>
    render(
      <TagPickDialog
        mode="remove"
        tags={tags}
        count={3}
        counts={
          new Map([
            ['a', 2],
            ['b', 1],
          ])
        }
        onPick={onPick}
        onCancel={() => {}}
      />,
    )
  show([tag('a'), tag('b')])
  key('ArrowDown')
  show([tag('b'), tag('a')])
  expect(current()?.getAttribute('aria-description')).toBe('Remove from 1 note')
  key('Enter')
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ tagId: 'b', name: 'b' })
  show([tag('a')])
  expect(current()).toBeNull()
  key('Enter')
  expect(onPick).toHaveBeenCalledTimes(1)
})

it('prefers the exact tag typed over an earlier substring match', () => {
  const { render, key, type } = mount()
  const onPick = vi.fn<(pick: TagPick) => void>()
  render(
    <TagPickDialog
      mode="add"
      tags={[tag('a', 'Book reviews'), tag('b', 'Review')]}
      count={3}
      counts={new Map()}
      onPick={onPick}
      onCancel={() => {}}
    />,
  )
  type('review')
  key('Enter')
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ tagId: 'b', name: 'Review' })
})

it('reports the number actually moving and keeps the intended notebook across a tree refresh', () => {
  const { render, key, row, current } = mount()
  const onMove = vi.fn<(id: string | null) => void>()
  const show = (names: string[]) =>
    render(
      <MoveNoteDialog
        tree={names.map(book)}
        title="Move"
        value={undefined}
        selection={{
          count: 3,
          books: new Map([
            [null, 1],
            ['Work', 2],
          ]),
        }}
        onMove={onMove}
        onCancel={() => {}}
      />,
    )
  show(['Work', 'Inbox'])
  expect(row(0).getAttribute('aria-description')).toBe('Move 2 notes')
  expect(row(1).getAttribute('aria-description')).toBe('Move 1 note')
  key('ArrowDown')
  show(['Inbox', 'Work'])
  key('Enter')
  expect(onMove).toHaveBeenCalledExactlyOnceWith('Work')
  show(['Inbox'])
  expect(current()).toBeNull()
  key('Enter')
  expect(onMove).toHaveBeenCalledTimes(1)
})
