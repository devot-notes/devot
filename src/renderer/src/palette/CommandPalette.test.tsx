// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, it, expect, vi } from 'vitest'
import { CommandPalette } from './CommandPalette'
import type { PaletteSource, PaletteEntry } from './results'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const host = document.createElement('div')
let root: Root | undefined
const store = 'devot.palette.pins.v1'
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host.remove()
  localStorage.removeItem(store)
})
const graph: PaletteEntry = { kind: 'command', id: 'view.graph', label: 'Network' }
const note: PaletteEntry = { kind: 'note', id: 'personal', label: 'My project' }
async function mount(initialScope?: PaletteSource, command = [graph]) {
  if (root) await act(async () => root?.unmount())
  document.body.append(host)
  root = createRoot(host)
  const run = vi.fn<() => void>()
  const entries = {
    command,
    note: [note],
    source: [{ kind: 'source' as const, id: 'command', label: 'Choose an action' }],
    book: [],
    tag: [],
    line: [],
    content: [],
    saved: [],
  }
  await act(async () =>
    root!.render(
      <CommandPalette
        entries={entries}
        initialScope={initialScope}
        actions={() => ({ primary: { label: 'Open', run } })}
        outlineMarkdown=""
        onClose={(pick) => {
          void pick?.()
        }}
      />,
    ),
  )
  return run
}
const enter = async (options: KeyboardEventInit = {}) =>
  act(async () => {
    host
      .querySelector('input')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options }),
      )
  })
const labels = () =>
  [...host.querySelectorAll('[role="option"] .palette-label')].map((o) => o.textContent)
it('pins only command IDs, keeps input focus and runs the first pin from the root', async () => {
  const picked = await mount('command')
  await enter({ altKey: true, isComposing: true })
  expect(localStorage.getItem(store)).toBeNull()
  await enter({ altKey: true })
  await enter({ altKey: true, repeat: true })
  expect(picked).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(host.querySelector('input'))
  expect(localStorage.getItem(store)).toBe('["view.graph"]')
  const run = await mount()
  expect(labels()).toEqual(['Network', 'Choose an action'])
  await enter()
  expect(run).toHaveBeenCalledTimes(1)
})
it('filters missing and duplicate commands and removes pins without running them', async () => {
  localStorage.setItem(store, '["unknown","view.graph","view.graph","personal","note.new"]')
  const run = await mount()
  expect(labels()).toEqual(['Network', 'Choose an action'])
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')!.click(),
  )
  expect(labels()).toEqual(['Choose an action'])
  expect(run).not.toHaveBeenCalled()
  expect(localStorage.getItem(store)).toBe('["note.new"]')
})
it('does not retain user content, even in a damaged store', async () => {
  localStorage.setItem(store, '{')
  await mount('note')
  await enter({ altKey: true })
  expect(localStorage.getItem(store)).toBe('{')
  expect(host.querySelector('.palette-pin')).toBeNull()
})

it('pins the row under the pointer without accidentally executing it', async () => {
  const run = await mount('command', [graph, { ...graph, id: 'note.new', label: 'Create' }])
  await act(async () => host.querySelectorAll<HTMLElement>('.palette-pin-target')[1]!.click())
  expect(run).not.toHaveBeenCalled()
  expect(localStorage.getItem(store)).toBe('["note.new"]')
  expect(document.activeElement).toBe(host.querySelector('input'))
})

it('runs the displayed slot only from the empty root, keeping absent command slots reserved', async () => {
  localStorage.setItem(store, '["note.new","view.graph"]')
  const run = await mount()
  expect(host.querySelector('[role="option"]')?.getAttribute('aria-keyshortcuts')).toBe('Alt+2')
  const shortcut = { key: '@', code: 'Digit2', altKey: true }
  await enter({ ...shortcut, code: 'Digit1' })
  await enter({ ...shortcut, repeat: true })
  await enter({ ...shortcut, isComposing: true })
  await enter({ ...shortcut, shiftKey: true })
  expect(run).not.toHaveBeenCalled()
  await enter(shortcut)
  expect(run).toHaveBeenCalledOnce()
  const scoped = await mount('command')
  await enter(shortcut)
  expect(scoped).not.toHaveBeenCalled()
})

it('reorders available pins, keeping focus and never invoking a moved command', async () => {
  localStorage.setItem(store, '["view.graph","note.new"]')
  const run = await mount(undefined, [graph, { ...graph, id: 'note.new', label: 'Create' }])
  await enter({ key: 'ArrowDown', altKey: true })
  expect(localStorage.getItem(store)).toBe('["note.new","view.graph"]')
  expect(host.querySelector('[aria-selected="true"] .palette-label')?.textContent).toBe('Network')
  await enter({ key: 'ArrowUp', altKey: true })
  expect(localStorage.getItem(store)).toBe('["view.graph","note.new"]')
  expect(document.activeElement).toBe(host.querySelector('input'))
  expect(run).not.toHaveBeenCalled()
})
