// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteSummary } from '../../core'
import type { Core } from './core-client'
import { ListHeader } from './ListHeader'
import { SearchField } from './SearchField'
import { useSearch, useSearchRuns } from './useSearch'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', true))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const host = document.createElement('div')
let unmount: () => void
beforeEach(() => {
  vi.useFakeTimers()
  document.body.append(host)
})
afterEach(() => {
  act(unmount)
  host.remove()
  vi.useRealTimers()
})

function mount() {
  let reply!: (ids: string[]) => void
  const search = vi.fn<() => Promise<{ found: NoteSummary[]; capped: boolean }>>(
    () =>
      new Promise((resolve) => {
        reply = (ids) => resolve({ found: ids.map((id) => ({ id }) as NoteSummary), capped: false })
      }),
  )
  const core = { search, searchByMeaning: async () => [] } as unknown as Core
  const focus = vi.fn<(id: string | undefined) => void>()
  function Library() {
    const state = useSearch(core)
    useSearchRuns(state, { inView: false, scope: undefined })
    const { searchField, query, setQuery, submitSearch } = state
    const rows = state.results?.found ?? [{ id: 'previous' }]
    return (
      <ListHeader
        title="Notes"
        count={rows.length}
        onCreate={undefined}
        onFilterDone={() => focus(rows[0]?.id)}
        filter={
          <SearchField
            ref={searchField}
            value={query}
            placeholder="Search"
            onChange={setQuery}
            onClear={() => setQuery('')}
            onSubmit={submitSearch}
          />
        }
      />
    )
  }
  const root = createRoot(host)
  unmount = () => root.unmount()
  act(() => root.render(<Library />))
  const input = host.querySelector('input')!
  const type = (text: string) =>
    act(() => {
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = () =>
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
  const answer = (ids: string[]) =>
    act(async () => {
      reply(ids)
      await vi.advanceTimersByTimeAsync(0)
    })
  type('zebra')
  return { input, focus, search, enter, answer, type }
}

it.each(['debouncing', 'in flight'])(
  'one Return waits for the matching row while %s',
  async (when) => {
    const ui = mount()
    if (when === 'in flight') await act(() => vi.advanceTimersByTimeAsync(120))
    ui.enter()
    expect(ui.search).toHaveBeenCalledTimes(1)
    expect(ui.focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(ui.input)
    await ui.answer(['match'])
    expect(ui.focus.mock.calls).toEqual([['match']])
  },
)

it.each(['another query', 'blur and refocus', 'composition', 'no matches'])(
  'does not take the keyboard after %s',
  async (when) => {
    const ui = mount()
    ui.enter()
    if (when === 'another query') ui.type('zenith')
    if (when === 'blur and refocus')
      act(() => {
        ui.input.blur()
        ui.input.focus()
      })
    if (when === 'composition')
      act(() => {
        ui.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      })
    await ui.answer(when === 'no matches' ? [] : ['match'])
    if (when === 'another query') {
      await act(() => vi.advanceTimersByTimeAsync(120))
      await ui.answer(['other'])
    }
    expect(ui.focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(ui.input)
  },
)
