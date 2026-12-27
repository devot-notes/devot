// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveLocale, setLocale, t } from '../i18n'
import { CodeLanguageDialog } from './CodeLanguageDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../icons/Icon', () => ({ Icon: () => null }))

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})
function show(current = 'js', ok = true) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const choose = vi.fn<(value: string) => boolean>(() => ok)
  const close = vi.fn<() => void>()
  act(() => root?.render(<CodeLanguageDialog current={current} choose={choose} close={close} />))
  const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!
  const type = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const press = (key: string, extra = {}) =>
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...extra }))
    })
  const active = () => document.getElementById(input.getAttribute('aria-activedescendant') ?? '')
  return { input, choose, close, type, press, active }
}

it('checks the current language, searches aliases and commits the exact requested alias by keyboard', () => {
  const { input, choose, close, type, press, active } = show()
  expect(input).toBe(document.activeElement)
  expect(document.querySelector('[aria-checked="true"]')?.textContent).toContain('JavaScript')
  expect(document.querySelectorAll('[role="option"]').length).toBeLessThan(200)
  type('p')
  press('ArrowDown')
  const next = active()
  press('ArrowUp')
  expect(active()).not.toBe(next)
  type('py')
  expect(active()?.textContent).toContain('Python')
  press('Enter', { isComposing: true })
  expect(choose).not.toHaveBeenCalled()
  press('Enter')
  expect(choose).toHaveBeenCalledExactlyOnceWith('py')
  expect(close).toHaveBeenCalledOnce()
})

it('offers an explicit way to clear the language, handles an empty search, and never writes when cancelled', () => {
  const { type, press, active, choose, close } = show('unknown')
  type('not-a-language-123456789')
  expect(active()).toBeNull()
  press('Enter')
  type('')
  expect(document.querySelector('[role="option"]')?.textContent).toContain('No Language')
  act(() => {
    document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
  })
  expect(choose).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

it('retains the dialog with a clear warning for concurrent edits', () => {
  const { type, press, choose, close } = show('js', false)
  type('typescript')
  press('Enter')
  expect(choose).toHaveBeenCalledExactlyOnceWith('typescript')
  expect(close).not.toHaveBeenCalled()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('changed')
  press('Enter')
  expect(choose).toHaveBeenCalledOnce()
})

it('defaults to familiar language words instead of the first alias alphabetically', () => {
  const { choose } = show('py')
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
  const row = (name: string) =>
    rows.find((option) => option.querySelector('.pick-name')?.textContent === name)!
  expect(row('Python').querySelector('code')?.textContent).toBe('py')
  expect(row('XML').querySelector('code')?.textContent).toBe('xml')
  expect(row('Ruby').querySelector('code')?.textContent).toBe('ruby')
  act(() => row('JavaScript').click())
  expect(choose).toHaveBeenCalledExactlyOnceWith('javascript')
})

it('finds a display name with spaces even when only the short alias can go in Markdown', () => {
  const { type, active, choose, press } = show('ts')
  type('common lisp')
  expect(active()?.textContent).toContain('Common Lisp')
  press('Enter')
  expect(choose).toHaveBeenCalledExactlyOnceWith('lisp')
})

it('updates the title and options in the same open dialog after a language change', async () => {
  const { input, active } = show('')
  try {
    await act(async () => {
      await setLocale(resolveLocale(['zh-Hans']))
    })
    expect(t('editor.noLanguage')).not.toBe('No Language')
    expect(document.querySelector('.sheet-title')?.textContent).toBe(t('editor.codeLanguage'))
    expect(active()?.textContent).toContain(t('editor.noLanguage'))
    expect(input).toBe(document.activeElement)
  } finally {
    await act(async () => {
      await setLocale('en')
    })
  }
})
