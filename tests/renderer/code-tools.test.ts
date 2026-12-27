import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { cssRules } from '../support/css-rules'

const css = readFileSync('src/renderer/src/app.css', 'utf8')
const rules = cssRules(css)
const state = (match: string, property: string) =>
  rules.find((rule) => rule.selector.includes(match) && rule.body.has(property))?.body.get(property)

it('wraps long tokens without misaligning a separate line-number gutter', () => {
  expect(state(".code-wrap[aria-pressed='true']", 'white-space')).toBe('pre-wrap')
  expect(state(".code-wrap[aria-pressed='true']", 'overflow-wrap')).toBe('anywhere')
  expect(state(".code-wrap[aria-pressed='true']", 'grid-template-columns')).toBe('minmax(0, 1fr)')
  expect(state(".code-wrap[aria-pressed='true']) .code-gutter", 'display')).toBe('none')
})

it('prints the full code and original line numbers even after folding or wrapping on screen', () => {
  const screen = [...css.matchAll(/@media screen\s*\{([\s\S]*?)\n\}/g)]
    .map((match) => match[1])
    .join(' ')
  expect(screen).toContain(".code-fold[aria-expanded='false']")
  expect(screen).toContain(".code-wrap[aria-pressed='true']")
  expect(css).toMatch(/@media print\s*\{\s*\[data-devot-ui\]\s*\{\s*display: none;/)
})

it('shows the tools on keyboard focus and keeps the folded disclosure visible', () => {
  expect(state('.code-tools:focus-within', 'opacity')).toBe('1')
  expect(state('.code-tools > button:focus-visible', 'outline')).toContain('focus-ring')
  expect(state(".code-fold[aria-expanded='false']", 'opacity')).toBe('1')
})

it('keeps the alias in the selected language row on the same foreground as its name', () => {
  const picker = cssRules(readFileSync('src/renderer/src/editor/codeLanguageDialog.css', 'utf8'))
  const selected = picker.find(
    ({ selector }) => selector.includes("aria-selected='true'") && selector.endsWith('> code'),
  )
  expect(selected?.body.get('color')).toBe('inherit')
})
