// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DatePicker } from './DatePicker'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../icons/Icon', () => ({ Icon: () => null }))

it('browses with the month controls without changing a timestamp, then jumps to Now', () => {
  const createdAt = new Date(2024, 0, 31, 19).getTime()
  const updatedAt = new Date(2024, 8, 1, 12).getTime()
  const now = new Date(2024, 2, 12, 9).getTime()
  const onPending = vi.fn<(at: number | null) => void>()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.useFakeTimers({ toFake: ['Date'], now })
  try {
    act(() =>
      root.render(
        <DatePicker
          at={createdAt}
          field="created"
          label="Created"
          locale="en-US"
          info={{ createdAt, updatedAt }}
          onCancel={() => {}}
          onPending={onPending}
          onSet={async () => 'saved'}
        />,
      ),
    )
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Next Month"]')!.click())
    expect(host.querySelector('.date-picker-month')?.textContent).toBe('February 2024')
    expect(onPending).toHaveBeenCalledExactlyOnceWith(createdAt)
    act(() => host.querySelector<HTMLButtonElement>('.date-picker-button')!.click())
    expect(host.querySelector('.date-picker-month')?.textContent).toBe('March 2024')
    expect(host.querySelector('.date-picker-days')?.getAttribute('data-slide')).toBe('next')
    expect(host.querySelector('[aria-selected=true]')?.textContent).toBe('12')
    expect(onPending).toHaveBeenLastCalledWith(now)
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
  }
})
