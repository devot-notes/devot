// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  memoryStorage,
  restoreLocalStorage,
  useMemoryLocalStorage,
} from '../../../../tests/support/local-storage'
import { FocusToggle, useWritingTools, writingStore } from './WritingTools'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../icons/Icon', () => ({ ToolIcon: () => null }))

beforeEach(useMemoryLocalStorage)
afterAll(restoreLocalStorage)

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function Harness() {
  return useWritingTools().tools
}

describe('writing tools', () => {
  it('starts off and keeps independent preferences per window', () => {
    const storage = memoryStorage()
    const primary = writingStore(storage, 'main')
    const secondary = writingStore(storage, 'main-2')
    expect(primary.load()).toEqual({ paragraph: false, center: false })
    primary.save({ center: true, paragraph: false })
    expect(primary.load()).toEqual({ paragraph: false, center: true })
    expect(secondary.load()).toEqual({ paragraph: false, center: false })
    primary.save({ center: true, paragraph: true })
    expect(primary.load()).toEqual({ paragraph: true, center: true })
    primary.save({ center: false, paragraph: true })
    expect(primary.load()).toEqual({ paragraph: true, center: false })
    primary.save({ center: false, paragraph: false })
    expect(primary.load()).toEqual({ paragraph: false, center: false })
  })

  it('exposes both switches independently and restores them across mounts', () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(<Harness />))
    const buttons = () => [...host.querySelectorAll('button')]
    const toggles = () => buttons().map((b) => b.getAttribute('aria-pressed'))
    expect(toggles()).toEqual(['false', 'false'])
    for (const button of buttons()) {
      expect(button.getAttribute('aria-label')).toBeTruthy()
      expect(button.title).toBeTruthy()
    }
    act(() => buttons()[0]!.click())
    expect(toggles()).toEqual(['true', 'false'])
    act(() => buttons()[1]!.click())
    act(() => root!.render(null))
    act(() => root!.render(<Harness />))
    expect(toggles()).toEqual(['true', 'true'])
  })
})

it('keeps pointer toggles from taking the caret while keyboard activation stays on the control', () => {
  const host = document.createElement('div')
  const editor = document.createElement('textarea')
  document.body.append(host, editor)
  root = createRoot(host)
  const toggle = vi.fn<() => void>()
  const focusEditor = vi.fn<() => void>(() => editor.focus())
  act(() => root!.render(<FocusToggle active={false} toggle={toggle} focusEditor={focusEditor} />))
  const button = host.querySelector('button')!
  const down = new MouseEvent('mousedown', { button: 0, cancelable: true, bubbles: true })
  button.dispatchEvent(down)
  expect(down.defaultPrevented).toBe(true)
  button.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
  expect(document.activeElement).toBe(editor)
  button.focus()
  button.click()
  expect(document.activeElement).toBe(button)
  expect(toggle).toHaveBeenCalledTimes(2)
  expect(focusEditor).toHaveBeenCalledOnce()
})
