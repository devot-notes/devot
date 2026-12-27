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

const mount = () => {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onChange = vi.fn<(next: TableSettings) => void>()
  const props = { columns, settings, onChange }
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
