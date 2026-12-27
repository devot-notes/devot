// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { settle } from '../../../tests/support/render-hook'
import type { NoteSummary } from '../../core'
import { NoteTable, type NoteTableProps } from './NoteTable'

const notes: NoteSummary[] = Array.from({ length: 100 }, (_, index) => ({
  id: String(index),
  title: 'Note ' + index,
  bookId: null,
  createdAt: 1,
  updatedAt: 1,
  status: 'none',
  tagIds: [],
  pinned: false,
  bodyVersion: 1,
}))

let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

async function show(load?: NoteTableProps['properties']) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onWrite = vi.fn<NonNullable<NoteTableProps['onWrite']>>(async () => {})
  const properties = async () => ({
    '0': Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => ['property' + index, index === 0 ? true : index]),
    ),
  })
  act(() =>
    root.render(
      <NoteTable
        view="all|"
        title="All Notes"
        notes={notes}
        tags={new Map()}
        properties={load ?? properties}
        onCreate={undefined}
        onSelect={() => {}}
        onWrite={onWrite}
        fittedWidth={640}
        selected={undefined}
      />,
    ),
  )
  await settle()
  const scroll = host.querySelector<HTMLElement>('.table-scroll')!
  const cell = (row: number, column: number) =>
    host.querySelector<HTMLElement>(
      '[aria-rowindex="' + (row + 2) + '"] [aria-colindex="' + (column + 1) + '"]',
    )
  const key = (target: HTMLElement, name: string, ctrlKey = false) =>
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, ctrlKey, bubbles: true, cancelable: true }),
      )
    })
  return { host, scroll, cell, key, onWrite }
}

it('keeps the focused cell visible while jumping across a virtualized grid', async () => {
  const { host, scroll, cell, key } = await show()
  expect(host.querySelector('[role="grid"]')?.getAttribute('aria-colcount')).toBe('44')
  expect(host.querySelectorAll('[role="columnheader"]').length).toBeLessThan(16)
  expect(cell(99, 43)).toBeNull()
  key(cell(0, 0)!, 'End', true)
  expect(scroll.scrollTop).toBeGreaterThan(0)
  expect(scroll.scrollLeft).toBeGreaterThan(0)
  expect(document.activeElement).toBe(cell(99, 43))
  key(cell(99, 43)!, 'Home')
  expect(document.activeElement).toBe(cell(99, 0))
  expect(scroll.scrollLeft).toBe(0)
  key(cell(99, 0)!, 'Home', true)
  expect(scroll.scrollTop).toBe(0)
  expect(document.activeElement).toBe(cell(-1, 0)?.querySelector('button'))
})

it('can navigate from a clicked checkbox without toggling it twice', async () => {
  const { cell, key, onWrite } = await show()
  const check = cell(0, 4)!.querySelector('input')!
  act(() => {
    check.focus()
    check.click()
  })
  key(check, 'ArrowRight')
  expect(document.activeElement).toBe(cell(0, 5))
  expect(onWrite).toHaveBeenCalledExactlyOnceWith('0', 'property0', false)
})

it('preserves an open editor across a long scroll and tabs from the last column to the next row', async () => {
  const { scroll, cell, key, onWrite } = await show()
  key(cell(0, 0)!, 'End')
  const target = cell(0, 43)!
  key(target, 'Enter')
  const input = target.querySelector('input')!
  act(() => {
    scroll.scrollLeft = 0
    scroll.scrollTop = 2700
    scroll.dispatchEvent(new Event('scroll'))
  })
  expect(input.isConnected).toBe(true)
  key(input, 'Tab')
  expect(document.activeElement).toBe(cell(1, 0))
  expect(onWrite).not.toHaveBeenCalled()
})

it('keeps unloaded cells read-only and lets failed reads retry without reloading the window', async () => {
  const properties = vi
    .fn<NonNullable<NoteTableProps['properties']>>()
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ '0': { due: '2027-05-06' } })
  const { host, cell } = await show(properties)
  const retry = host.querySelector<HTMLButtonElement>('.table-load-error button')
  expect(retry).not.toBeNull()
  act(() => retry!.click())
  await settle()
  expect(properties).toHaveBeenCalledTimes(2)
  expect(host.querySelector('.table-load-error')).toBeNull()
  expect(cell(0, 4)?.textContent).toContain('2027')
})

it('never edits an empty-looking cell in a batch that has not arrived', async () => {
  const many = Array.from({ length: 501 }, (_, index) => ({ ...notes[0]!, id: String(index) }))
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onWrite = vi.fn<NonNullable<NoteTableProps['onWrite']>>(async () => {})
  let resolve!: (properties: Record<string, { done: boolean }>) => void
  const properties = async (ids: string[]) =>
    ids[0] === '0'
      ? { '0': { done: true } }
      : new Promise<Record<string, { done: boolean }>>((done) => {
          resolve = done
        })
  act(() =>
    root.render(
      <NoteTable
        view="all|"
        title="All Notes"
        notes={many}
        tags={new Map()}
        properties={properties}
        onCreate={undefined}
        onSelect={() => {}}
        onWrite={onWrite}
        fittedWidth={640}
        selected={undefined}
      />,
    ),
  )
  await settle()
  expect(host.querySelector('progress')?.value).toBe(500)
  const first = host.querySelector<HTMLElement>('[role="rowheader"]')!
  act(() => {
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true }))
  })
  const last = host.querySelector<HTMLElement>('[aria-rowindex="502"] [aria-colindex="5"]')!
  expect(last.getAttribute('aria-readonly')).toBe('true')
  act(() => {
    last.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
  })
  expect(onWrite).not.toHaveBeenCalled()
  await act(async () => resolve({ '500': { done: true } }))
  expect(host.querySelector('progress')).toBeNull()
  expect(last.getAttribute('aria-readonly')).toBeNull()
  expect(last.querySelector('input')?.checked).toBe(true)
})
