// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { settle } from '../../../../tests/support/render-hook'
import { restoreLocalStorage, useMemoryLocalStorage } from '../../../../tests/support/local-storage'
import type { Core } from '../core-client'
import type { NoteSummary } from '../../../core'
import { DRAG_NOTE } from '../dragData'
import { NoteTabBar } from './NoteTabBar'
import { NoteReference } from './NoteReference'
import type { NoteTabs } from './useNoteTabs'
import { referenceWidth } from './noteTabs'

vi.mock('../preview/Preview', () => ({
  Preview: ({ markdown }: { markdown: string }) => <article>{markdown}</article>,
}))
beforeEach(useMemoryLocalStorage)
afterEach(restoreLocalStorage)

function actions() {
  return {
    enabled: true,
    temporary: 'a',
    key: 'test',
    pending: false,
    reference: undefined,
    notes: ['a', 'b', 'c'].map((id) => ({ id, title: id, bodyVersion: 1 }) as NoteSummary),
    activate: vi.fn<(id: string) => void>(),
    move: vi.fn<(from: string, to: string) => void>(),
    openBeside: vi.fn<(id: string) => void>(),
    close: vi.fn<(id: string) => Promise<void>>(),
    closeReference: vi.fn<() => void>(),
    openTab: vi.fn<(id: string) => Promise<void>>(),
  } as NoteTabs
}
it('supports keyboard activation, reordering and close, and drops into the split target', () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const tabs = actions()
  act(() => root.render(<NoteTabBar tabs={tabs} selected="a" load={undefined} />))
  const name = host.querySelector('.note-tab-name')!
  const press = (key: string, altKey = false) =>
    act(() => {
      name.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, altKey }))
    })
  act(() => {
    name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  expect(tabs.openTab).toHaveBeenCalledWith('a')
  press('ArrowLeft')
  expect(tabs.activate).toHaveBeenCalledWith('c')
  press('ArrowRight', true)
  expect(tabs.move).toHaveBeenCalledWith('a', 'b')
  press('Delete')
  expect(tabs.close).toHaveBeenCalledWith('a')
  const start = new Event('dragstart', { bubbles: true })
  const drop = new Event('drop', { bubbles: true, cancelable: true })
  const data = new DataTransfer()
  for (const event of [start, drop]) Object.defineProperty(event, 'dataTransfer', { value: data })
  act(() => {
    host.querySelectorAll('.note-tab')[1]!.dispatchEvent(start)
    host.querySelector('.note-tabs > .note-tab-action')!.dispatchEvent(drop)
  })
  expect(tabs.openBeside).toHaveBeenCalledWith('b')
  act(() => root.unmount())
})
it('allows a newer read to overtake the reference without opening another editor', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const tabs = actions()
  let release: (body: { bodyMd: string }) => void = () => {}
  const slow = new Promise<{ bodyMd: string }>((resolve) => {
    release = resolve
  })
  const read = vi
    .fn<() => Promise<{ bodyMd: string }>>()
    .mockReturnValueOnce(slow)
    .mockResolvedValue({ bodyMd: 'new' })
  const core = { read } as unknown as Core
  const render = (bodyVersion: number) =>
    act(() =>
      root.render(
        <NoteReference
          tabs={tabs}
          core={core}
          note={{ ...tabs.notes[1]!, bodyVersion }}
          onOpenNote={tabs.activate}
          split={false}
          inspectorWidth={0}
        />,
      ),
    )
  render(1)
  render(2)
  await settle()
  release({ bodyMd: 'old' })
  await settle()
  expect(host.querySelector('article')?.textContent).toBe('new')
  act(() => host.querySelector<HTMLButtonElement>('.note-reference-header .button')!.click())
  expect(tabs.activate).toHaveBeenCalledWith('b')
  act(() => root.unmount())
})
it('reserves room for the inspector and both sides of a preview split', () => {
  expect(referenceWidth(1080, 240, true)).toEqual({ min: 240, max: 360, default: 280 })
  expect(referenceWidth(412, 0, false)).toEqual({ min: 206, max: 206, default: 206 })
  expect(referenceWidth(900, 0, false)).toEqual({ min: 240, max: 660, default: 450 })
})
it('exposes split and new-tab drops for single note drags before any tab exists', () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const tabs = { ...actions(), notes: [] }
  act(() => root.render(<NoteTabBar tabs={tabs} selected="a" load={undefined} />))
  expect(host.childElementCount).toBe(0)
  const transfer = new DataTransfer()
  transfer.setData(DRAG_NOTE, 'b')
  const send = (target: EventTarget, type: string) =>
    act(() => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: transfer })
      target.dispatchEvent(event)
    })
  send(document, 'dragstart')
  expect(host.querySelectorAll('.note-tab-drop')).toHaveLength(2)
  send(host.querySelectorAll('.note-tab-drop')[1]!, 'drop')
  expect(tabs.openBeside).toHaveBeenCalledWith('b')
  expect(host.childElementCount).toBe(0)
  act(() => root.unmount())
  host.remove()
})
