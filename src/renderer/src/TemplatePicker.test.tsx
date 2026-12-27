// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { NoteSummary, TemplateDraft } from '../../core'
import type { Core } from './core-client'
import { TemplatePicker } from './TemplatePicker'
import { starterTemplates } from './starterTemplates'

vi.mock('./preview/Preview', () => ({
  Preview: ({ markdown }: { markdown: string }) => <div>{markdown}</div>,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Draft = TemplateDraft & { bookId: string | null }
type Props = ComponentProps<typeof TemplatePicker>
const note = (id: string, title: string): NoteSummary => ({
  id,
  title,
  bodyVersion: 1,
  createdAt: 1,
  updatedAt: 1,
  tagIds: [],
  pinned: false,
  bookId: null,
  status: 'none',
})
const draft = (id: string): Draft => ({
  title: id,
  body: 'Draft ' + id,
  notebook: null,
  bookId: null,
  tags: [],
  status: null,
})

const unmounts: Array<() => void> = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
})

async function mount(extra: Partial<Props> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  unmounts.push(() => {
    act(() => root.unmount())
    host.remove()
  })
  const onCreate = vi.fn<(id: string) => void>()
  const templateDraft = vi.fn<(id: string) => Promise<Draft>>(async (id) => draft(id))
  let props: Props = {
    core: { templateDraft } as unknown as Core,
    books: [],
    bookId: null,
    recent: [],
    templates: [note('a', 'Alpha'), note('b', 'Beta')],
    locales: ['en'],
    onCreate,
    onCancel: () => {},
    ...extra,
  }
  const update = async (patch: Partial<Props>) => {
    props = { ...props, ...patch }
    await act(async () => root.render(<TemplatePicker {...props} />))
  }
  await update({})
  const input = host.querySelector<HTMLInputElement>('input')!
  const rows = () => [...host.querySelectorAll<HTMLElement>('[role=option]')]
  const active = () => rows().find((row) => row.getAttribute('aria-selected') === 'true')
  const filter = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const key = (pressed: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: pressed, bubbles: true, cancelable: true, ...init }),
      )
    })
  const preview = () => host.querySelector('.templates-preview')!.textContent
  return { host, rows, active, filter, key, update, onCreate, templateDraft, preview }
}

it('finds untitled templates by the displayed headline with words in either order', async () => {
  const ui = await mount({
    templates: [note('a', ''), note('b', 'Operations')],
    headlines: async () => ({ a: 'Weekly Café Review' }),
  })
  expect(ui.rows().map((row) => row.textContent)).toContain('Weekly Café Review')
  await ui.filter('review   CAFE\u0301')
  expect(ui.rows().map((row) => row.textContent)).toEqual(['Weekly Café Review'])
  expect(ui.preview()).toContain('Draft a')
  await ui.key('Enter')
  expect(ui.onCreate).toHaveBeenCalledExactlyOnceWith('a')
})

it('puts recent starters in the same order as recent personal templates without duplicates', async () => {
  const starter = starterTemplates()[1]!
  const ui = await mount({ recent: [starter.id, 'b', starter.id, 'gone'] })
  expect(
    ui
      .rows()
      .map((row) => row.textContent)
      .slice(0, 3),
  ).toEqual([starter.title, 'Beta', 'Alpha'])
  expect(ui.rows().filter((row) => row.textContent === starter.title)).toHaveLength(1)
  await ui.key('Enter', { isComposing: true })
  expect(ui.onCreate).not.toHaveBeenCalled()
  await ui.key('Enter')
  expect(ui.onCreate).toHaveBeenCalledExactlyOnceWith(starter.id)
})

it('keeps an explicit selection through reordering without applying a replacement after deletion', async () => {
  const ui = await mount()
  await ui.key('ArrowDown')
  expect(ui.active()?.textContent).toBe('Beta')
  await ui.update({ templates: [note('c', 'Aardvark'), note('a', 'Alpha'), note('b', 'Beta')] })
  expect(ui.active()?.textContent).toBe('Beta')
  await ui.update({ templates: [note('c', 'Aardvark'), note('a', 'Alpha')] })
  expect(ui.preview()).toContain('Choose another template')
  await ui.key('Enter')
  expect(ui.onCreate).not.toHaveBeenCalled()
  await ui.key('ArrowDown')
  await ui.key('Enter')
  expect(ui.onCreate).toHaveBeenCalledExactlyOnceWith('c')
})

it('prefers the exact displayed name without rearranging groups or stealing selection keys', async () => {
  const ui = await mount({
    templates: [note('a', 'Meeting'), note('b', 'Meeting notes')],
    recent: ['b'],
  })
  await ui.filter('meeting')
  expect(ui.rows().map((row) => row.textContent)).toEqual(['Meeting notes', 'Meeting'])
  expect(ui.active()?.textContent).toBe('Meeting')
  await ui.key('ArrowUp', { shiftKey: true })
  await ui.key('ArrowUp', { isComposing: true })
  await ui.key('Enter')
  expect(ui.onCreate).toHaveBeenCalledExactlyOnceWith('a')
})

it('requests a new preview for the current fill target, even when the selected template is unchanged', async () => {
  const target = { title: 'Review', bookId: 'work', tags: ['team'], status: 'active' as const }
  const ui = await mount({ target })
  expect(ui.templateDraft).toHaveBeenCalledWith('a', expect.any(Number), null, target)
  const next = { ...target, title: 'Review tomorrow' }
  await ui.update({ target: next })
  expect(ui.templateDraft).toHaveBeenCalledTimes(2)
  expect(ui.templateDraft).toHaveBeenLastCalledWith('a', expect.any(Number), null, next)
  await ui.update({ target: null })
  expect(ui.preview()).not.toContain('Draft a')
  await ui.key('Enter')
  expect(ui.onCreate).not.toHaveBeenCalled()
})

it('refreshes an edited template in place and ignores late previews of older versions', async () => {
  let finish!: (value: Draft) => void
  const pending = new Promise<Draft>((resolve) => {
    finish = resolve
  })
  const ui = await mount()
  expect(ui.preview()).toContain('Draft a')
  ui.templateDraft.mockReturnValueOnce(pending)
  const edited = { ...note('a', 'Alpha'), bodyVersion: 2, updatedAt: 2 }
  await ui.update({ templates: [edited] })
  expect(ui.preview()).not.toContain('Draft a')
  expect(ui.host.querySelector('.templates-preview')?.getAttribute('aria-busy')).toBe('true')
  ui.templateDraft.mockResolvedValueOnce(draft('latest'))
  await ui.update({ templates: [{ ...edited, bodyVersion: 3, updatedAt: 3 }] })
  expect(ui.preview()).toContain('Draft latest')
  await act(async () => finish(draft('older')))
  expect(ui.preview()).toContain('Draft latest')
  await ui.filter('al')
  await ui.filter('alp')
  expect(ui.templateDraft).toHaveBeenCalledTimes(3)
})

it('retries a failed preview without leaking errors or allowing a failed choice to be accepted', async () => {
  const ui = await mount()
  ui.templateDraft.mockRejectedValueOnce(new Error('private details'))
  await ui.key('ArrowDown')
  expect(ui.preview()).not.toContain('private details')
  expect(ui.host.querySelector('[role=alert]')?.textContent).toContain('preview')
  const create = ui.host.querySelector<HTMLButtonElement>('.button-default')!
  expect(create.disabled).toBe(true)
  await ui.key('Enter')
  await act(async () => {
    ui.active()!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  expect(ui.onCreate).not.toHaveBeenCalled()
  await act(async () =>
    ui.host.querySelector<HTMLButtonElement>('.templates-preview button')!.click(),
  )
  expect(ui.host.querySelector('[role=alert]')).toBeNull()
  expect(document.activeElement).toBe(ui.host.querySelector('input'))
  expect(ui.preview()).toContain('Draft b')
  expect(create.disabled).toBe(false)
  await ui.key('Enter')
  expect(ui.onCreate).toHaveBeenCalledExactlyOnceWith('b')
})

it('keeps starter labels and previews in the active language after a live switch', async () => {
  const { setLocale, currentLocale } = await import('./i18n')
  const locale = currentLocale()
  const ui = await mount({ templates: [] })
  const first = starterTemplates()[0]!
  try {
    await act(() => setLocale('zh-hans'))
    expect(ui.active()?.textContent).toBe(starterTemplates()[0]!.title)
    expect(ui.active()?.textContent).not.toBe(first.title)
    expect(ui.templateDraft).toHaveBeenCalledTimes(2)
    expect(ui.templateDraft).toHaveBeenLastCalledWith(first.id, expect.any(Number), null, undefined)
  } finally {
    await act(() => setLocale(locale))
  }
})
