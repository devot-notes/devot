// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, it, expect, vi } from 'vitest'
import { Reader } from './Reader'
import { PageControl } from './PageControl'
import type { PageContent } from './text'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | undefined
const host = document.createElement('div')
afterEach(async () => {
  await act(async () => root?.unmount())
  host.remove()
})
const enter = async (shiftKey = false, isComposing = false) =>
  act(async () => {
    host
      .querySelector('input')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, shiftKey, isComposing }),
      )
  })
const type = async (value: string) =>
  act(async () => {
    const el = host.querySelector('input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
async function mount(
  read: (n: number) => Promise<PageContent>,
  append?: (text: string) => boolean,
  initialQuery?: string,
) {
  document.body.append(host)
  root = createRoot(host)
  const copy = vi.fn<(text: string) => void>()
  let navigate!: (n: number) => void
  function Harness() {
    const [page, go] = useState(1)
    useEffect(() => {
      navigate = go
    }, [go])
    return (
      <Reader
        initialQuery={initialQuery}
        append={append}
        read={read}
        page={page}
        total={3}
        go={go}
        copy={copy}
      />
    )
  }
  await act(async () => root!.render(<Harness />))
  return { copy, go: (n: number) => act(async () => navigate(n)) }
}
it('reads only the visible page, starts a document search on Return and wraps backwards', async () => {
  const read = vi.fn<(n: number) => Promise<PageContent>>(async (n) => ({
    text: ['Intro', 'plain text', 'two Two'][n - 1]!,
    partial: false,
  }))
  await mount(read)
  expect(document.activeElement).toBe(host.querySelector('input'))
  await type('two')
  expect(read.mock.calls.flat()).toEqual([1])
  await enter(false, true)
  expect(read.mock.calls.flat()).toEqual([1])
  await enter()
  expect(host.querySelector('mark[data-current]')?.textContent).toBe('two')
  await enter(true)
  expect(host.querySelector('mark[data-current]')?.textContent).toBe('Two')
  await type('XXX')
  await enter()
  expect(host.textContent).toContain('No matches')
})
it('cancels a pending search when its query changes', async () => {
  let resolve!: (page: PageContent) => void
  const pending = new Promise<PageContent>((done) => {
    resolve = done
  })
  await mount(async (n) => (n === 2 ? pending : { text: 'current', partial: false }))
  await type('new')
  await enter()
  await type('current')
  await act(async () => resolve({ text: 'new', partial: false }))
  expect(host.querySelector('mark')?.textContent).toBe('current')
})
it('copies only selected text inside the reader', async () => {
  const append = vi.fn<(s: string) => boolean>(() => true)
  const { copy, go } = await mount(
    async () => ({ text: 'first line\nsecond', partial: false }),
    append,
  )
  const area = host.querySelector<HTMLElement>('.pdf-transcript')!
  const range = document.createRange()
  range.setStart(area.firstChild!, 0)
  range.setEnd(area.firstChild!, 5)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  await act(async () => {
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  })
  const button = host.querySelector<HTMLButtonElement>('.pdf-quote')!
  expect(button.disabled).toBe(false)
  await act(async () => button.click())
  expect(copy).toHaveBeenCalledWith('first')
  const save = host.querySelector<HTMLButtonElement>('.pdf-append')!
  await act(async () => save.click())
  expect(append).toHaveBeenCalledWith('first')
  await go(2)
  await act(async () => save.click())
  expect(append).toHaveBeenCalledTimes(1)
  await act(async () => {
    selection.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
  })
  expect(button.disabled).toBe(true)
})
it('allows searching again after leaving and returning during a search', async () => {
  const { go } = await mount(async (n) =>
    n === 2 ? new Promise<PageContent>(() => {}) : { text: 'first', partial: false },
  )
  await type('missing')
  await enter()
  await go(3)
  await go(1)
  expect(host.querySelector<HTMLButtonElement>('button')!.disabled).toBe(false)
})
it('returns focus to the page number after committing or cancelling a jump', async () => {
  document.body.append(host)
  root = createRoot(host)
  const go = vi.fn<(n: number) => void>()
  await act(async () => root!.render(<PageControl page={1} total={3} go={go} />))
  for (const key of ['Escape', 'Enter']) {
    await act(async () => host.querySelector('button')!.click())
    await type('4')
    await enter()
    expect(go).not.toHaveBeenCalled()
    expect(host.querySelector('input')!.getAttribute('aria-invalid')).toBe('true')
    await type('2')
    await act(async () => {
      host
        .querySelector('input')!
        .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    })
    expect(document.activeElement).toBe(host.querySelector('button'))
  }
  expect(go).toHaveBeenCalledExactlyOnceWith(2)
})

it('highlights a cited passage on its page without reading other pages', async () => {
  const read = vi.fn<(n: number) => Promise<PageContent>>(async () => ({
    text: 'Here\nand there and here and there',
    partial: false,
  }))
  await mount(read, undefined, 'Here and there')
  expect(host.querySelector('mark[data-current]')?.textContent).toBe('Here\nand there')
  await enter()
  expect(host.querySelector('mark[data-current]')?.textContent).toBe('here and there')
  expect(read).toHaveBeenCalledTimes(2)
})
