// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { TableOptions, TableConditions } from './TableOptions'
import { NO_SETTINGS, type TableColumn, type TableSettings } from './table'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const columns: TableColumn[] = [
  { id: 'field:title', field: 'title' },
  { id: 'field:tags', field: 'tags' },
  { id: 'property:due', key: 'due', type: 'date' },
  { id: 'property:done', key: 'done', type: 'checkbox' },
]
const settings: TableSettings = {
  ...NO_SETTINGS,
  hidden: ['property:due'],
  sort: { column: 'field:tags', descending: true },
  filters: { 'property:done': 'checked', 'field:tags': 'filled' },
}

let root: Root
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})

const mount = (extra: TableColumn[] = []) => {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onChange = vi.fn<(next: TableSettings) => void>()
  const props = { columns: [...columns, ...extra], settings, onChange }
  act(() =>
    root.render(
      <>
        <TableOptions {...props} />
        <TableConditions {...props} />
      </>,
    ),
  )
  const click = (selector: string) => act(() => host.querySelector<HTMLElement>(selector)!.click())
  const open = () => click('button[aria-haspopup="dialog"]')
  return { host, click, open, onChange }
}

it('lets the user stage column changes and keeps the frozen title in place', () => {
  const { host, click, open, onChange } = mount()
  open()
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Title"]')?.disabled).toBe(true)
  click('input[aria-label="Tags"]')
  click('input[aria-label="due"]')
  click('button[aria-label="Move due up"]')
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Move due up')
  expect(document.activeElement?.getAttribute('aria-disabled')).toBe('true')
  expect(onChange).not.toHaveBeenCalled()
  click('.button-default')
  expect(host.querySelector('dialog')).toBeNull()
  expect(onChange).toHaveBeenCalledWith({
    ...settings,
    sort: undefined,
    filters: { 'property:done': 'checked' },
    hidden: ['field:tags'],
    order: ['property:due', 'field:tags', 'property:done'],
  })
})

it('finds hidden properties and discards changes on Escape', () => {
  const { host, click, open, onChange } = mount()
  open()
  const search = host.querySelector<HTMLInputElement>('.pick-filter')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'DU')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(1)
  click('input[aria-label="due"]')
  act(() => {
    host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }))
  })
  expect(host.querySelector('dialog')).toBeNull()
  expect(onChange).not.toHaveBeenCalled()
})

it('can clear a single condition even when the column is outside the viewport', () => {
  const { host, click, onChange } = mount()
  expect(host.querySelectorAll('.table-conditions button')).toHaveLength(3)
  click('button[aria-label="Clear filter for done"]')
  expect(onChange).toHaveBeenCalledWith({ ...settings, filters: { 'field:tags': 'filled' } })
  click('button[aria-label="Clear sort for Tags"]')
  expect(onChange).toHaveBeenLastCalledWith({ ...settings, sort: undefined })
})

function wideTable() {
  const extra = Array.from({ length: 12000 }, (_, i): TableColumn => ({
    id: `property:Metric ${i}`,
    key: 'Metric ' + i,
    type: 'number',
  }))
  const view = mount(extra)
  view.open()
  const search = view.host.querySelector<HTMLInputElement>('.pick-filter')!
  const find = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, value)
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
  return { ...view, find }
}

it('bounds the number of controls on wide tables and retains keyboard focus across a page boundary', () => {
  const { host, click } = wideTable()
  const rows = host.querySelectorAll<HTMLElement>('[data-table-column]')
  expect(rows.length).toBeLessThan(65)
  const last = rows[rows.length - 1]!
  const down = last.querySelectorAll('button')[1]!
  const label = down.getAttribute('aria-label')
  act(() => down.click())
  expect(host.querySelector('[data-table-column]')?.getAttribute('data-table-column')).toBe(
    last.getAttribute('data-table-column'),
  )
  expect(document.activeElement?.getAttribute('aria-label')).toBe(label)
  click('button[aria-label="Previous columns"]')
  expect(host.querySelector('[data-table-column]')?.getAttribute('data-table-column')).toBe(
    'field:title',
  )
  click('button[aria-label="Next columns"]')
  expect(host.querySelector('[data-table-column]')?.getAttribute('data-table-column')).toBe(
    last.getAttribute('data-table-column'),
  )
})

it('finds a distant field and moves it next to the title in one action', () => {
  const { host, click, find, onChange } = wideTable()
  find('metric 11999')
  expect(host.querySelectorAll('[data-table-column]')).toHaveLength(1)
  click('button[aria-label="Move Metric 11999 next to Title"]')
  expect(host.querySelectorAll('[data-table-column]')[1]?.getAttribute('data-table-column')).toBe(
    'property:Metric 11999',
  )
  click('.button-default')
  expect(onChange.mock.calls[0]?.[0].order?.[0]).toBe('property:Metric 11999')
})

it('shows only matching columns across all pages and keeps the title', () => {
  const { host, click, find, onChange } = wideTable()
  find('metric 1')
  click('button[aria-label="Show matching columns only"]')
  click('.button-default')
  const result = onChange.mock.calls[0]?.[0]
  expect(result?.hidden).toContain('property:Metric 235')
  expect(result?.hidden).not.toContain('property:Metric 11999')
  expect(result?.hidden).not.toContain('field:title')
  expect(result?.filters).toEqual({})
  expect(result?.sort).toBeUndefined()
  expect(host.querySelector('dialog')).toBeNull()
})
