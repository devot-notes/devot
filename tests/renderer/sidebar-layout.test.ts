import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { cssRules } from '../support/css-rules'

const rules = cssRules(readFileSync('src/renderer/src/app.css', 'utf8'))
const value = (selector: string, key: string) =>
  rules
    .findLast((rule) => rule.selector.split(', ').includes(selector) && rule.body.has(key))
    ?.body.get(key)

it('caps notebook indentation while preserving room for two normal child levels at minimum width', () => {
  const reserve = value('.books li', '--book-label-room')
  expect(reserve).toContain('var(--size-sidebar-min-width)')
  expect(reserve).toContain('2 * var(--space-7)')
  const indent = value('.books li', '--book-indent')
  expect(indent).toContain('clamp(')
  expect(indent).toContain('100% - var(--book-label-room)')
  expect(value('.book-row > .disclosure', 'inset-inline-start')).toContain('var(--book-indent)')
})

it('lets truncatable labels and counts shrink before squeezing the section actions', () => {
  expect(value('.section-header > span:first-child', 'text-overflow')).toBe('ellipsis')
  expect(value('.section-tools', 'flex')).toBe('none')
  expect(value('.sidebar .source-count', 'text-overflow')).toBe('ellipsis')
  expect(value('.sidebar .source-label', 'min-width')).toContain('min(')
})

it('gives sidebar search the available height and keeps the pane toggle clear of the trigger', () => {
  const finder = cssRules(readFileSync('src/renderer/src/sidebar/finder.css', 'utf8'))
  const rule = (selector: string) => finder.find((entry) => entry.selector === selector)?.body
  expect(rule('.sidebar-finder ~ :is(.sources, .sidebar-scroll)')?.get('display')).toBe('none')
  expect(rule('.sidebar-find-results')?.get('overflow-y')).toBe('auto')
  expect(rule('.sidebar-find-results')?.get('min-height')).toBe('0')
  expect(rule('.sidebar .sidebar-find-trigger[data-shifted]')?.get('inset-inline-end')).toContain(
    'var(--size-toolbar-control)',
  )
})
