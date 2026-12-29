// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Connections } from './Connections'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../icons/Icon', () => ({ Icon: () => null }))
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  document.dir = ''
})

const field = () => document.querySelector<HTMLInputElement>('input')!
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.note-info-link')]
const links = () => [...document.querySelectorAll<HTMLButtonElement>('.note-info-mention-link')]
const more = () => document.querySelector<HTMLButtonElement>('.note-info-more')!
const key = (target: HTMLElement, value: string, extra: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    key: value,
    bubbles: true,
    cancelable: true,
    ...extra,
  })
  act(() => {
    target.dispatchEvent(event)
  })
  return event.defaultPrevented
}
function show(count: number, kind: 'backlinks' | 'mentions' = 'backlinks') {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const notes = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    name: 'Entry ' + i,
    excerpt: 'Read later',
  }))
  const open = vi.fn<(id: string) => void>()
  const link = vi.fn<(id: string) => void>()
  const draw = (items = notes, linking?: string) =>
    act(() =>
      root!.render(
        <Connections
          notes={items}
          kind={kind}
          retry={undefined}
          onOpen={open}
          onLink={link}
          linking={linking}
        />,
      ),
    )
  draw()
  return { open, link, draw, notes }
}

describe('navigating related notes', () => {
  it('announces total list size and moves focus to the newly revealed page', () => {
    show(17)
    const initial = rows().length
    expect(rows()[0]!.parentElement!.getAttribute('aria-setsize')).toBe('17')
    act(() => {
      more().focus()
      more().click()
    })
    expect(more()).toBeNull()
    expect(document.activeElement).toBe(rows()[initial])
    expect(rows()[initial]!.parentElement!.getAttribute('aria-posinset')).toBe(String(initial + 1))
  })
  it('moves between search and results, expands one page, and returns with the slash key', () => {
    show(90)
    const initial = rows().length
    act(() => field().focus())
    key(field(), 'ArrowUp')
    expect(document.activeElement).toBe(rows().at(-1))
    key(rows().at(-1)!, 'ArrowDown')
    expect(rows()).toHaveLength(2 * initial)
    expect(document.activeElement).toBe(rows()[initial])
    key(rows()[initial]!, 'Home')
    expect(document.activeElement).toBe(rows()[0])
    key(rows()[0]!, 'ArrowUp')
    expect(document.activeElement).toBe(field())
    key(field(), 'ArrowDown')
    key(rows()[0]!, 'End')
    expect(document.activeElement).toBe(rows().at(-1))
    key(rows().at(-1)!, '/')
    expect(document.activeElement).toBe(field())
  })
  it('does not intercept IME or modified arrow keys, or cross between unrelated sections', () => {
    show(2)
    const first = rows()[0]!
    act(() => first.focus())
    expect(key(first, 'ArrowDown', { isComposing: true })).toBe(false)
    expect(key(first, 'ArrowDown', { metaKey: true })).toBe(false)
    expect(key(first, 'ArrowUp')).toBe(false)
    expect(document.activeElement).toBe(first)
  })
  it('follows the same action between mentions and restores focus after linking removes an item', () => {
    const { draw, notes } = show(3, 'mentions')
    document.dir = 'rtl'
    act(() => rows()[0]!.focus())
    key(rows()[0]!, 'ArrowLeft')
    expect(document.activeElement).toBe(links()[0])
    key(links()[0]!, 'ArrowDown')
    expect(document.activeElement).toBe(links()[1])
    key(links()[1]!, 'ArrowRight')
    expect(document.activeElement).toBe(rows()[1])
    act(() => {
      links()[1]!.focus()
      links()[1]!.click()
    })
    draw(notes, '1')
    expect(document.activeElement).toBe(rows()[1])
    draw(notes.filter(({ id }) => id !== '1'))
    expect(document.activeElement).toBe(rows()[1])
    expect(rows()[1]!.textContent).toContain('Entry 2')
  })
  it('leaves an empty result accessible after the last link and restores a failed action', () => {
    const { draw, notes } = show(1, 'mentions')
    act(() => {
      links()[0]!.focus()
      links()[0]!.click()
    })
    draw(notes, '0')
    act(() => links()[0]!.blur())
    draw(notes)
    expect(document.activeElement).toBe(links()[0])
    act(() => links()[0]!.click())
    draw(notes, '0')
    draw([])
    expect(document.activeElement?.getAttribute('role')).toBe('status')
  })

  it('keeps the keyboard where the user moved it while a mention was being linked', () => {
    const { draw, notes } = show(19, 'mentions')
    act(() => {
      links()[0]!.focus()
      links()[0]!.click()
    })
    draw(notes, '0')
    act(() => field().focus())
    draw(notes.slice(1))
    expect(document.activeElement).toBe(field())
  })
})
