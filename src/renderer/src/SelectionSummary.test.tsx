// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { NoteSummary, TagRecord } from '../../core'
import { SelectionSummary } from './SelectionSummary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})
const note = (id: string, tagIds: string[], more: Partial<NoteSummary> = {}): NoteSummary => ({
  id,
  title: id,
  bookId: null,
  tagIds,
  pinned: false,
  status: 'none',
  bodyVersion: 0,
  createdAt: 0,
  updatedAt: 0,
  ...more,
})
const tag = (id: string, name = id) => ({ id, name, color: null }) as TagRecord
function show(notes: NoteSummary[], tags: TagRecord[], readOnly = false) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onPutTag = vi.fn<(id: string) => void>()
  const onRemoveTag = vi.fn<(id: string) => void>()
  const onStatus = vi.fn<() => void>()
  const noop = () => {}
  act(() =>
    root.render(
      <SelectionSummary
        notes={notes}
        tags={tags}
        view="notes"
        readOnly={readOnly}
        onPin={noop}
        onMove={noop}
        onTrash={noop}
        onRestore={noop}
        onDelete={noop}
        onCopyLinks={noop}
        onPutTag={onPutTag}
        onAddTag={noop}
        onRemoveTag={onRemoveTag}
        onStatus={onStatus}
      />,
    ),
  )
  return { host, onPutTag, onRemoveTag, onStatus }
}

const three = [
  note('a', ['one', 'two'], { pinned: true, status: 'active' }),
  note('b', ['two'], { status: 'active' }),
  note('c', ['two']),
]

it('shows how many values would change for each status and for a partial pin', () => {
  const { host, onStatus } = show(three, [tag('one'), tag('two')])
  const pin = host.querySelector<HTMLButtonElement>('[aria-description="Pin 2 notes"]')
  expect(pin?.textContent).toContain('Pin to Top')
  act(() => host.querySelector<HTMLButtonElement>('.popup')!.click())
  const options = Array.from(host.querySelectorAll<HTMLElement>('[role=option]'))
  const active = options.find((row) => row.textContent?.includes('Active'))!
  expect(active.getAttribute('aria-description')).toBe('Change 1 note')
  expect(
    options.find((row) => row.textContent?.includes('On Hold'))?.getAttribute('aria-description'),
  ).toBe('Change 3 notes')
  act(() => active.click())
  expect(onStatus).toHaveBeenCalledExactlyOnceWith('active')
})

it('offers to fill partial tags by ID, without adding a second same-name tag', () => {
  const { host, onPutTag, onRemoveTag } = show(three, [tag('one', 'Review'), tag('two', 'Review')])
  const buttons = host.querySelectorAll<HTMLButtonElement>('.selection-tag-add')
  expect(buttons).toHaveLength(1)
  expect(buttons[0]?.getAttribute('aria-label')).toBe('Add Review to 2 notes')
  expect(buttons[0]?.textContent).toContain('1/3')
  act(() => buttons[0]!.click())
  expect(onPutTag).toHaveBeenCalledExactlyOnceWith('one')
  const remove = host.querySelectorAll<HTMLButtonElement>('.chip-remove')
  expect(remove[0]?.getAttribute('aria-description')).toBe('Remove from 1 note')
  expect(remove[1]?.getAttribute('aria-description')).toBe('Remove from 3 notes')
  act(() => remove[1]!.click())
  expect(onRemoveTag).toHaveBeenCalledExactlyOnceWith('two')
})

it('bounds the initial tag controls for a very large selection and can show further tags', () => {
  const tags = Array.from({ length: 2000 }, (_, i) => tag(String(i)))
  const notes = tags.map(({ id }) => note(id, [id]))
  const { host } = show(notes, tags)
  const count = () => host.querySelectorAll('.chip-remove').length
  expect(count()).toBe(24)
  act(() => host.querySelector<HTMLButtonElement>('.selection-more-tags')!.click())
  expect(count()).toBe(48)
})

it('respects a read-only selection for the new tag completion action', () => {
  const { host } = show(three, [tag('one'), tag('two')], true)
  expect(host.querySelector('.selection-tag-add')).toBeNull()
  expect(host.querySelector('.selection-meta')?.hasAttribute('inert')).toBe(true)
})

it('keeps all labels readable when the selection controls are inert', () => {
  const tags = Array.from({ length: 30 }, (_, i) => tag(String(i)))
  const { host } = show(
    tags.map(({ id }) => note(id, [id])),
    tags,
    true,
  )
  expect(host.querySelectorAll('.chip-label')).toHaveLength(30)
  expect(host.querySelector('.selection-more-tags')).toBeNull()
})
