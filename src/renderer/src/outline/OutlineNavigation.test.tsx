// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textStore } from '../textStore'
import { lineStore } from './lineStore'
import { OutlinePanel } from './OutlinePanel'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const { chevrons } = vi.hoisted(() => ({ chevrons: vi.fn<() => null>(() => null) }))
vi.mock('../Chevron', () => ({ Chevron: chevrons }))
vi.mock('../icons/Icon', () => ({ Icon: () => null }))

let root: Root | undefined
let host: HTMLElement
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  host?.remove()
})

const rows = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')]
const search = () => host.querySelector<HTMLInputElement>('.outline-filter input')!
const key = (node: HTMLElement, value: string, isComposing = false) => {
  act(
    () =>
      void node.dispatchEvent(
        new KeyboardEvent('keydown', { key: value, isComposing, bubbles: true, cancelable: true }),
      ),
  )
}
function filter(value: string) {
  act(() => {
    search().focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), value)
    search().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function mount(folded = new Set<string>(), preview?: HTMLElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const caret = lineStore()
  const text = textStore('# Work\nOne\nTwo\n## Research\n### Design\n# Home\n## Design')
  const onJump = vi.fn<(line: number) => void>()
  const onLeave = vi.fn<() => void>()
  const onToggle = vi.fn<(key: string) => void>()
  act(() =>
    root!.render(
      <OutlinePanel
        text={text}
        caret={caret}
        mode={preview ? 'preview' : 'edit'}
        previewPane={preview ? { element: preview, topLine: () => 1, offsetOf: () => 0 } : null}
        folded={folded}
        onJump={onJump}
        onLeave={onLeave}
        onToggle={onToggle}
      />,
    ),
  )
  return { caret, onJump, onLeave, onToggle }
}

describe('navigating the outline', () => {
  it('moves within a section without rendering its outline again', () => {
    const { caret } = mount()
    const before = chevrons.mock.calls.length
    expect(before).toBeGreaterThan(0)
    act(() => caret.set(3))
    expect(chevrons).toHaveBeenCalledTimes(before)
    act(() => caret.set(4))
    expect(host.querySelector('[aria-current]')?.textContent).toBe('Research')
  })
  it('finds folded headings in document order with their parent path and restores folds', () => {
    const { onToggle, onJump } = mount(new Set(['1:Work:0']))
    expect(rows()).toHaveLength(3)
    filter('dESign')
    expect(rows().map((row) => row.querySelector('.outline-path')?.textContent)).toEqual([
      'Work / Research',
      'Home',
    ])
    expect(rows()[0]!.getAttribute('aria-level')).toBe('1')
    expect(rows()[0]!.hasAttribute('aria-expanded')).toBe(false)
    key(search(), 'Enter')
    expect(onJump).toHaveBeenCalledWith(5)
    expect(document.activeElement).toBe(rows()[0])
    key(rows()[0]!, 'ArrowDown')
    key(rows()[1]!, 'Enter')
    expect(onJump).toHaveBeenLastCalledWith(7)
    key(rows()[1]!, 'Escape')
    expect(document.activeElement).toBe(search())
    expect(search().value).toBe('')
    expect(rows()).toHaveLength(3)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('supports search from the keyboard without stealing composition keys', () => {
    const { onJump, onLeave } = mount()
    key(rows()[0]!, '/')
    expect(document.activeElement).toBe(search())
    filter('Work')
    key(search(), 'Enter', true)
    expect(onJump).not.toHaveBeenCalled()
    key(search(), 'Escape', true)
    expect(search().value).toBe('Work')
    filter('No match')
    expect(rows()).toHaveLength(0)
    expect(host.querySelector('[role="status"]')?.textContent).toContain('No matching headings')
    key(search(), 'Enter')
    expect(onJump).not.toHaveBeenCalled()
    key(search(), 'Escape')
    expect(search().value).toBe('')
    key(search(), 'ArrowUp')
    expect(document.activeElement).toBe(rows().at(-1))
    key(rows().at(-1)!, 'Escape')
    expect(onLeave).toHaveBeenCalledTimes(1)
  })

  it('moves into an expanded branch and back without toggling it', () => {
    const { onToggle } = mount()
    key(rows()[0]!, 'ArrowRight')
    expect(document.activeElement).toBe(rows()[1])
    key(rows()[1]!, 'ArrowRight')
    expect(document.activeElement).toBe(rows()[2])
    key(rows()[2]!, 'ArrowLeft')
    expect(document.activeElement).toBe(rows()[1])
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('returns focus to the visible preview on Escape', () => {
    const preview = document.createElement('article')
    preview.tabIndex = 0
    document.body.append(preview)
    try {
      const { onLeave } = mount(new Set(), preview)
      key(rows()[0]!, 'Escape')
      expect(document.activeElement).toBe(preview)
      expect(onLeave).not.toHaveBeenCalled()
    } finally {
      preview.remove()
    }
  })
})
