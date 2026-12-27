// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sizes } from '../theme/tokens'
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

function mount(folded = new Set<string>(), preview?: HTMLElement, markdown?: string) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const caret = lineStore()
  const text = textStore(markdown ?? '# Work\nOne\nTwo\n## Research\n### Design\n# Home\n## Design')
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

describe('long outlines', () => {
  const many = Array.from({ length: 4096 }, (_, i) => '# Topic ' + i).join('\n')
  const ul = () => host.querySelector<HTMLUListElement>('.outline-tree')!
  const height = Number.parseFloat(sizes['size.note-info-row'])

  it('keeps only nearby rows mounted, plus the current heading and keyboard destination', () => {
    const { onJump, caret } = mount(new Set(), undefined, many)
    expect(rows().length).toBeLessThan(100)
    expect(rows()[0]!.getAttribute('aria-setsize')).toBe('4096')
    act(() => caret.set(3000))
    expect(host.querySelector('[aria-current]')?.textContent).toBe('Topic 2999')
    const first = rows()[0]!
    act(() => first.focus())
    key(first, 'End')
    expect(document.activeElement?.textContent).toBe('Topic 4095')
    expect(document.activeElement?.getAttribute('aria-posinset')).toBe('4096')
    key(document.activeElement as HTMLElement, 'Enter')
    expect(onJump).toHaveBeenCalledWith(4096)
    key(document.activeElement as HTMLElement, 'Home')
    expect(document.activeElement?.textContent).toBe('Topic 0')
    expect(rows().length).toBeLessThan(100)
  })

  it('scrolls and filters beyond the first mounted rows and pages by the viewport', () => {
    mount(new Set(), undefined, many)
    Object.defineProperty(ul(), 'clientHeight', { value: 10 * height })
    act(() => {
      ul().scrollTop = height * 2050
      ul().dispatchEvent(new Event('scroll'))
    })
    expect(rows().find((row) => row.textContent === 'Topic 2050')).toBeDefined()
    expect(rows().length).toBeLessThan(100)
    key(
      rows().find((row) => row.textContent === 'Topic 2050')!,
      'PageDown',
    )
    expect(document.activeElement?.textContent).toBe('Topic 2059')
    key(document.activeElement as HTMLElement, 'PageUp')
    expect(document.activeElement?.textContent).toBe('Topic 2050')
    filter('Topic 3987')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]!.textContent).toBe('Topic 3987')
    expect(ul().scrollTop).toBe(0)
  })

  it('keeps the current section in view without stealing focus from someone browsing the tree', () => {
    const { caret } = mount(new Set(), undefined, many)
    Object.defineProperty(ul(), 'clientHeight', { value: 10 * height })
    act(() => caret.set(2001))
    expect(ul().scrollTop).toBeGreaterThanOrEqual(height * 1991)
    expect(ul().scrollTop).toBeLessThanOrEqual(height * 2000)
    const previous = ul().scrollTop
    const current = host.querySelector<HTMLElement>('[aria-current]')!
    act(() => current.focus())
    act(() => caret.set(3001))
    expect(ul().scrollTop).toBe(previous)
    expect(document.activeElement).toBe(current)
  })

  it('reports sibling positions for nested rows, even when most are not mounted', () => {
    const entries = Array.from({ length: 300 }, (_, i) => '## Part ' + i)
    mount(new Set(), undefined, ['# First', ...entries, '# Second'].join('\n'))
    expect(rows()[0]!.getAttribute('aria-setsize')).toBe('2')
    expect(rows()[1]!.getAttribute('aria-setsize')).toBe('300')
    expect(rows()[1]!.getAttribute('aria-posinset')).toBe('1')
    filter('Part')
    expect(rows()[0]!.getAttribute('aria-setsize')).toBe('300')
    expect(rows().length).toBeLessThan(100)
  })
})

describe('the outline of tasks in this note', () => {
  const picker = () => host.querySelector<HTMLSelectElement>('.outline-scope select')!
  const pick = (value: string) =>
    act(() => {
      picker().value = value
      picker().dispatchEvent(new Event('change', { bubbles: true }))
    })
  const body = '# Work\n- [ ] Review\n- [x] Send\n- [ ] Review\n# Home\n- [ ] Review'
  it('adds a single scope control only to notes with task markers', () => {
    mount()
    expect(picker()).toBeNull()
  })

  it('keeps the scope picker out of ordinary code samples and property blocks', () => {
    mount(new Set(), undefined, '---\n- [ ] fake\n---\n# Work\n~~~\n- [x] example\n~~~\n')
    expect(picker()).toBeNull()
  })

  it('follows task lines in long notes until a reader focuses the task list', () => {
    const text = Array.from({ length: 300 }, (_, i) => '- [ ] task ' + i).join('\n')
    const { caret } = mount(new Set(), undefined, text)
    pick('open')
    const list = host.querySelector<HTMLUListElement>('.outline-tree')!
    Object.defineProperty(list, 'clientHeight', { value: 320 })
    act(() => caret.set(270))
    expect(list.scrollTop).toBeGreaterThan(0)
    const before = list.scrollTop
    const current = host.querySelector<HTMLElement>('[aria-current]')!
    act(() => current.focus())
    act(() => caret.set(2))
    expect(list.scrollTop).toBe(before)
    expect(document.activeElement).toBe(current)
  })

  it('shows status, section and source line, and jumps to the exact repeated task', () => {
    const { onJump, caret } = mount(new Set(['1:Work:0']), undefined, body)
    pick('open')
    expect(rows()).toHaveLength(3)
    expect(rows()[1]!.getAttribute('aria-label')).toContain('Open')
    expect(rows()[1]!.textContent).toContain('Work')
    expect(rows()[1]!.querySelector('.outline-path')!.textContent).toMatch(/^Line 4/)
    key(rows()[1]!, 'Enter')
    expect(onJump).toHaveBeenCalledExactlyOnceWith(4)
    act(() => caret.set(4))
    expect(rows()[1]!.getAttribute('aria-current')).toBe('location')
    act(() => caret.set(5))
    expect(rows().some((row) => row.hasAttribute('aria-current'))).toBe(false)
    filter('home rev')
    expect(rows()).toHaveLength(1)
    key(search(), 'Enter')
    expect(onJump).toHaveBeenLastCalledWith(6)
    key(search(), 'Escape')
    pick('done')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]!.getAttribute('aria-label')).toContain('Completed')
    pick('headings')
    expect(rows().map((row) => row.textContent)).toEqual(['Work', 'Home'])
  })

  it('finds tasks even when there is no heading, and keeps the picker for empty results', () => {
    const { onJump } = mount(new Set(), undefined, '- [ ]\n- [ ] second')
    pick('all')
    expect(rows()[0]!.textContent).toContain('Untitled task')
    pick('done')
    expect(rows()).toHaveLength(0)
    expect(host.textContent).toContain('No matching tasks')
    pick('open')
    filter('second')
    key(search(), 'Enter')
    expect(onJump).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('windows thousands of tasks and keeps keyboard navigation available', () => {
    const text = Array.from({ length: 2048 }, (_, index) => '- [ ] task ' + index).join('\n')
    const { onJump } = mount(new Set(), undefined, text)
    pick('open')
    expect(rows().length).toBeLessThan(100)
    expect(rows()[0]!.getAttribute('aria-setsize')).toBe('2048')
    key(rows()[0]!, 'End')
    key(document.activeElement as HTMLElement, 'Enter')
    expect(onJump).toHaveBeenCalledExactlyOnceWith(2048)
  })
})
