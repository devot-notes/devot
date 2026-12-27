// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { earlyKeysWaiting, startEarlyKeys, takeEarlyKeys } from './earlyInput'
import { watchCompositions } from './ime'

afterEach(() => {
  document.body.replaceChildren()
})

function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

it('retains rapid typing for two notes across the first editor load and ignores composing and shortcut keys', async () => {
  const stop = watchCompositions(window)
  const first = startEarlyKeys()
  const text = '\u4e00\u4e8c\u4e09'.repeat(40)
  try {
    expect(earlyKeysWaiting()).toBe(true)
    expect(press('n', { metaKey: true })).toBe(false)
    expect(press('p', { ctrlKey: true })).toBe(false)
    expect(press('Enter', { isComposing: true })).toBe(false)
    window.dispatchEvent(new Event('compositionend'))
    expect(press('Enter')).toBe(false)
    for (const key of text) expect(press(key)).toBe(true)
    first.claim('first')
    const second = startEarlyKeys()
    second.claim('second')
    press('a')
    press('Backspace')
    press('b')
    const editor = await import('./editor/earlyKeys')
    expect(
      editor
        .takeEarlyKeys('first')
        .map(({ key }) => key)
        .join(''),
    ).toBe(text)
    expect(editor.takeEarlyKeys('second')).toEqual([{ key: 'b', shift: false }])
    expect(earlyKeysWaiting()).toBe(false)
    expect(takeEarlyKeys('first')).toEqual([])
  } finally {
    stop()
    first.fail()
    takeEarlyKeys('second')
  }
})

it('leaves typing in a newly opened dialog alone while a note is loading', () => {
  const ticket = startEarlyKeys()
  try {
    ticket.claim('pending')
    press('x')
    const dialog = document.createElement('dialog')
    const input = document.createElement('input')
    dialog.append(input)
    document.body.append(dialog)
    dialog.showModal()
    input.focus()
    expect(press('p')).toBe(false)
    expect(press('Enter')).toBe(false)
    expect(takeEarlyKeys('pending')).toEqual([{ key: 'x', shift: false }])
    expect(document.activeElement).toBe(input)
  } finally {
    ticket.fail()
  }
})

it('returns buffered keys to a text field on failure and preserves its caret', () => {
  const input = document.createElement('input')
  document.body.append(input)
  const replace = vi.spyOn(input, 'setRangeText')
  input.value = 'ab'
  input.focus()
  input.setSelectionRange(1, 1)
  const ticket = startEarlyKeys()
  press('c')
  ticket.fail()
  expect(input.value).toBe('acb')
  expect(replace).toHaveBeenCalledWith('c', 1, 1, 'end')
  expect(document.activeElement).toBe(input)
})

it('synchronously returns keys to an already loaded editor on failure', async () => {
  const { EditorView } = await import('@codemirror/view')
  await import('./editor/earlyKeys')
  // happy-dom fires selectionchange during the editor's own selection write. A browser queues it.
  const blockSynchronousChange = (event: Event) => event.stopImmediatePropagation()
  document.addEventListener('selectionchange', blockSynchronousChange, true)
  const view = new EditorView({ parent: document.body })
  try {
    view.contentDOM.focus()
    const ticket = startEarlyKeys()
    press('z')
    press('Enter')
    press('\u6587')
    ticket.fail()
    expect(view.state.doc.toString()).toBe('z\n\u6587')
  } finally {
    document.removeEventListener('selectionchange', blockSynchronousChange, true)
    view.destroy()
  }
})
