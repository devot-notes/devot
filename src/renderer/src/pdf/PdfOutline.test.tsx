// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { it, afterEach, expect, vi } from 'vitest'
import { PdfOutline } from './PdfOutline'
import { chapters, chapterPage, MAX_CHAPTERS } from './outline'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const host = document.createElement('div')
let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  host.remove()
})
const ref = { num: 11, gen: 0 }
const first = { title: 'Part I', dest: [0] }
const next = { title: 'Results', dest: 'results' }
const pdf = {
  numPages: 7,
  getOutline: async () => [{ ...first, items: [next] }],
  getDestination: async (name: string) => (name === 'results' ? [ref] : null),
  getPageIndex: async (r: typeof ref) => (r.num === 11 ? 6 : -1),
}

it('skips actions, URLs and malformed destinations but still includes their internal children', () => {
  const rows = chapters([
    { title: 'External', url: 'https://example.test', dest: [1], items: [first] },
    null,
    { title: 'Action', action: 'Print', dest: [3] },
    { title: 'JS', unsafeUrl: 'bad', dest: 'x' },
    { title: '', dest: [4] },
    next,
  ])
  expect(rows.items.map((x) => [x.title, x.depth])).toEqual([
    ['Part I', 1],
    ['Results', 0],
  ])
  expect(rows.partial).toBe(false)
  expect(chapters(null).items).toEqual([])
})
it('bounds both traversal and output even with pathological depth', () => {
  const cycle = { ...first, items: [] as unknown[] }
  cycle.items.push(cycle)
  expect(chapters([cycle]).items.length).toBeLessThanOrEqual(1)
  let chain: unknown = next
  for (let i = 0; i < 20000; i++) chain = { ...first, items: [chain] }
  const result = chapters([chain])
  expect(result.items).toHaveLength(MAX_CHAPTERS)
  expect(result.partial).toBe(true)
  expect(result.items.at(-1)?.depth).toBeLessThanOrEqual(4)
})
it('resolves only local page indexes or valid indirect refs within this document', async () => {
  expect(await chapterPage(pdf, [0])).toBe(1)
  expect(await chapterPage(pdf, 'results')).toBe(7)
  for (const dest of [
    'missing',
    [7],
    [-1],
    [1.5],
    [{ num: 11, gen: -1 }],
    [{ num: 0, gen: 0 }],
    ['file'],
    [],
  ])
    expect(await chapterPage(pdf, dest)).toBeUndefined()
})
it('reads the outline once, resolves only the chosen destination and ignores stale jumps', async () => {
  let answer!: (dest: unknown[]) => void
  const delayed = new Promise<unknown[]>((r) => {
    answer = r
  })
  const doc = {
    ...pdf,
    getOutline: vi.fn<typeof pdf.getOutline>(pdf.getOutline),
    getDestination: vi
      .fn<typeof pdf.getDestination>(pdf.getDestination)
      .mockImplementationOnce(() => delayed as Promise<(typeof ref)[]>),
  }
  const go = vi.fn<(page: number) => void>()
  document.body.append(host)
  root = createRoot(host)
  const render = async (page: number) =>
    act(async () => root!.render(<PdfOutline doc={doc} page={page} go={go} />))
  await render(2)
  expect(doc.getDestination).not.toHaveBeenCalled()
  const buttons = host.querySelectorAll('li button')
  await act(async () => (buttons[1] as HTMLButtonElement).click())
  await render(3)
  await act(async () => answer([ref]))
  expect(go).not.toHaveBeenCalled()
  await render(2)
  expect(host.querySelector('[role="status"]')?.textContent).toBe('')
  const field = host.querySelector('input')!
  expect(document.activeElement).toBe(field)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      field,
      'RESULTS',
    )
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.querySelectorAll('li')).toHaveLength(1)
  const enter = async (isComposing: boolean) =>
    act(async () => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing }),
      )
    })
  await enter(true)
  expect(go).not.toHaveBeenCalled()
  await enter(false)
  expect(go).toHaveBeenCalledWith(7)
  expect(doc.getOutline).toHaveBeenCalledTimes(1)
})

it('keeps the first render small and permits keyboard access to later chapters', async () => {
  const doc = {
    ...pdf,
    getOutline: async () =>
      Array.from({ length: 205 }, (_, i) => ({ title: 'Heading ' + i, dest: [i % 7] })),
  }
  const go = vi.fn<(page: number) => void>()
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<PdfOutline doc={doc} page={1} go={go} />))
  expect(host.querySelectorAll('li button')).toHaveLength(61)
  const field = host.querySelector('input')!
  const key = async (k: string) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
      )
    })
  await key('ArrowDown')
  expect(document.activeElement?.textContent).toBe('Heading 0')
  await key('ArrowUp')
  expect(document.activeElement).toBe(field)
  await act(async () => host.querySelector<HTMLButtonElement>('li:last-child button')!.click())
  expect(host.querySelectorAll('li button')).toHaveLength(121)
})

it('keeps in-note citations navigable even when the PDF outline could not load', async () => {
  const id = '019a0000-0000-7000-8000-000000000004'
  const body = '> Study context\n\n[PDF · 4](devot://file/' + id + '#page=4)'
  const reveal = vi.fn<(page: number, query: string) => void>()
  const note = { read: () => body }
  const doc = {
    ...pdf,
    getOutline: async () => {
      throw new Error('missing')
    },
  }
  const go = vi.fn<(page: number) => void>()
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root!.render(<PdfOutline onQuote={reveal} id={id} note={note} doc={doc} page={1} go={go} />),
  )
  const entry = host.querySelector<HTMLButtonElement>('li button')!
  expect(entry.textContent).toContain('Study context')
  await act(async () => entry.click())
  expect(reveal).toHaveBeenCalledWith(4, 'Study context')
  expect(go).not.toHaveBeenCalled()
})
