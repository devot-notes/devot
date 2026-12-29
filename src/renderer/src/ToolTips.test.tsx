// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ToolTips } from './ToolTips'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot>
let button: HTMLButtonElement
beforeEach(() => {
  const host = document.createElement('div')
  button = document.createElement('button')
  document.body.append(host, button)
  root = createRoot(host)
  act(() => root.render(<ToolTips />))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

function pointer(type: 'pointerover' | 'pointerdown') {
  act(() => {
    button.dispatchEvent(new PointerEvent(type, { bubbles: true }))
  })
}

it('keeps the action name separate from the affected count when a button toggles', () => {
  button.title = 'Pin 3 notes'
  button.textContent = 'Pin to Top'
  pointer('pointerover')
  expect(button.hasAttribute('title')).toBe(false)
  expect(button.hasAttribute('aria-label')).toBe(false)
  pointer('pointerdown')
  button.textContent = 'Unpin'
  button.title = 'Unpin 3 notes'
  pointer('pointerover')
  expect(button.hasAttribute('aria-label')).toBe(false)
  pointer('pointerdown')
  expect(button.title).toBe('Unpin 3 notes')
})

it('borrows only a title-only icon name and releases it when the title returns', () => {
  button.title = 'Show sidebar'
  pointer('pointerover')
  expect(button.getAttribute('aria-label')).toBe('Show sidebar')
  button.title = 'Hide sidebar'
  pointer('pointerdown')
  expect(button.title).toBe('Hide sidebar')
  expect(button.hasAttribute('aria-label')).toBe(false)
  pointer('pointerover')
  expect(button.getAttribute('aria-label')).toBe('Hide sidebar')
  button.setAttribute('aria-label', 'Collapse')
  pointer('pointerdown')
  expect(button.getAttribute('aria-label')).toBe('Collapse')
})

it('leaves explicit labels in place across hover and press', () => {
  button.title = 'Open (O)'
  button.setAttribute('aria-labelledby', 'label')
  pointer('pointerover')
  expect(button.hasAttribute('aria-label')).toBe(false)
  pointer('pointerdown')
  button.setAttribute('aria-label', 'Open')
  pointer('pointerover')
  pointer('pointerdown')
  expect(button.getAttribute('aria-label')).toBe('Open')
})
