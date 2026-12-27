// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { BookNode } from '../../core/books'
import type { TagRecord } from '../../core'
import { SavedSearchDialog, type SearchPreview } from './SavedSearchDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
})

function open(preview?: SearchPreview) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onSave = vi.fn<(change: { name: string; query: string }) => void>()
  const bookTree: BookNode[] = [
    {
      name: 'Work Notes',
      id: '019a0000-0000-7000-8000-000000000002',
      children: [],
      depth: 0,
      parentId: null,
      aiAccess: false,
      icon: null,
      iconColor: null,
    },
  ]
  const tags = [
    { name: 'Due Soon', id: '019a0000-0000-7000-8000-000000000001', color: null },
  ] as TagRecord[]
  act(() =>
    root.render(
      <SavedSearchDialog
        editing={false}
        layout="list"
        name="Review"
        query="plan OR weekly"
        onSave={onSave}
        onCancel={() => {}}
        tags={tags}
        bookTree={bookTree}
        preview={preview}
      />,
    ),
  )
  const select = (label: string, value: string) =>
    act(() => {
      const item = host.querySelector<HTMLSelectElement>('select[aria-label="' + label + '"]')!
      item.value = value
      item.dispatchEvent(new Event('change', { bubbles: true }))
    })
  const click = (label: string) =>
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click())
  const query = () => host.querySelector<HTMLInputElement>('input[aria-label="Query"]')!.value
  return { host, select, click, query, onSave }
}

it('builds a grouped saved search, removes the latest condition and saves the exact query', () => {
  const { host, query, select, click, onSave } = open()
  select('Condition field', 'tag')
  click('Add Condition')
  expect(query()).toBe('(plan OR weekly) tag:"Due Soon"')
  select('Condition field', 'book')
  select('Combine with query', 'exclude')
  click('Add Condition')
  expect(query()).toContain('-in:"Work Notes"')
  click('Undo Last Condition')
  expect(query()).toBe('(plan OR weekly) tag:"Due Soon"')
  act(() => host.querySelector<HTMLButtonElement>('.button-default')!.click())
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ name: 'Review', query: query(), layout: 'list' })
})

it('coalesces local previews and discards answers for a previous query', async () => {
  vi.useFakeTimers()
  let complete!: (result: { count: number; capped: boolean }) => void
  const preview = vi
    .fn<SearchPreview>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    .mockResolvedValue({ count: 7, capped: false })
  const { host, select, click, query } = open(preview)
  const advance = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
  await advance()
  expect(preview).toHaveBeenCalledWith('plan OR weekly')
  select('Condition field', 'tag')
  click('Add Condition')
  click('Undo Last Condition')
  select('Condition field', 'book')
  click('Add Condition')
  await advance()
  await act(async () => complete({ count: 999, capped: false }))
  await advance()
  expect(preview).toHaveBeenCalledTimes(2)
  expect(preview).toHaveBeenLastCalledWith(query())
  expect(host.querySelector('[role="status"]')?.textContent).toContain('7 notes')
  expect(host.textContent).not.toContain('999')
})

it('lets a new saved search open as a board without changing the expression', () => {
  const { host, select, onSave } = open()
  select('Layout', 'board')
  act(() => host.querySelector<HTMLButtonElement>('.button-default')!.click())
  expect(onSave).toHaveBeenCalledExactlyOnceWith({
    name: 'Review',
    query: 'plan OR weekly',
    layout: 'board',
  })
})
