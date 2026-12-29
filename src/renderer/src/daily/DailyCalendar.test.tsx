// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DailyNotesSettings } from '../../../core'
import { DailyCalendar, type DailyChoice } from './DailyCalendar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../icons/Icon', () => ({ Icon: () => null }))
vi.mock('../editorSettings', () => ({ useEditorSettings: () => settings }))

let settings: DailyNotesSettings
let root: Root | undefined
const now = new Date(2024, 0, 31, 23, 45, 1, 150)
const today = { id: 'a', title: '2024-01-31', bookId: 'work' }
const books = [
  { id: 'work', name: 'Work' },
  { id: 'log', name: 'Journal' },
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now })
  settings = { dailyTitleFormat: 'iso', dailyTemplate: null, dailyNotebook: null }
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

function show(props: Partial<Parameters<typeof DailyCalendar>[0]> = {}) {
  const onConfirm = vi.fn<(choice: DailyChoice) => void>()
  const onCancel = vi.fn<() => void>()
  if (!root) {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  }
  act(() =>
    root?.render(
      <DailyCalendar
        notes={[today]}
        books={books}
        templates={[]}
        editing
        onConfirm={onConfirm}
        onCancel={onCancel}
        {...props}
      />,
    ),
  )
  return { onConfirm, onCancel }
}

const press = (key: string, options: KeyboardEventInit = {}) =>
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }),
    )
  })

const click = (el: HTMLElement) => act(() => el.click())
const selected = () =>
  document.querySelector<HTMLElement>('[role="gridcell"][aria-selected="true"]')!
const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
  )!
const label = () => document.querySelector('dialog')!.textContent

describe('Daily notes calendar', () => {
  it.each([true, false])(
    'closes before the editor starts collecting typing and does not issue Cancel (existing %s)',
    (existing) => {
      let wasOpen: boolean | undefined
      const onConfirm = vi.fn<() => void>(() => {
        wasOpen = document.querySelector('dialog')?.open
      })
      const { onCancel } = show({ onConfirm, notes: existing ? [today] : [] })
      click(button(existing ? 'Open Note' : 'Create Note'))
      expect(onConfirm).toHaveBeenCalledOnce()
      expect(wasOpen).toBe(false)
      expect(onCancel).not.toHaveBeenCalled()
    },
  )

  it('opens on the local day, announces an entry, and never requests creation for Open', () => {
    const { onConfirm } = show()
    expect(document.querySelector('dialog')?.open).toBe(true)
    expect(document.querySelectorAll('[role="gridcell"]')).toHaveLength(42)
    expect(document.querySelectorAll('[role="gridcell"][tabindex="0"]')).toHaveLength(1)
    expect(document.activeElement).toBe(selected())
    expect(selected().getAttribute('aria-current')).toBe('date')
    expect(selected().getAttribute('aria-label')).toMatch(/January 31, 2024.*Has a note/)
    expect(label()).toContain('Work')
    expect(button('Open Note').disabled).toBe(false)
    press('Enter', { isComposing: true })
    expect(onConfirm).not.toHaveBeenCalled()
    press('Enter')
    expect(onConfirm).toHaveBeenCalledWith({ at: now.getTime(), settings, create: false })
  })

  it('pages across a leap day and a year with one moving tab stop, without creating while browsing', () => {
    const { onConfirm } = show()
    press('PageDown', { isComposing: true })
    expect(selected().textContent).toBe('31')
    press('PageDown')
    expect(selected().textContent).toBe('29')
    expect(label()).toContain('2024-02-29')
    expect(document.activeElement).toBe(selected())
    press('PageDown', { shiftKey: true })
    expect(label()).toContain('2025-02-28')
    press('ArrowRight')
    expect(label()).toContain('2025-03-01')
    press('t')
    expect(selected().getAttribute('aria-current')).toBe('date')
    click(button('Previous Month'))
    expect(label()).toContain('2023-12-31')
    click(button('Next Month'))
    click(document.querySelector<HTMLElement>('[aria-label^="Thursday, February 1, 2024"]')!)
    expect(label()).toContain('2024-02-01')
    press('Enter')
    press(' ')
    expect(onConfirm).not.toHaveBeenCalled()
    click(button('Create Note'))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onConfirm).toHaveBeenCalledWith({
      at: new Date(2024, 1, 1, 23, 45, 1, 150).getTime(),
      settings,
      create: true,
    })
  })

  it('restricts to the daily notebook and shows the selected template, including a workspace exit', () => {
    settings = { ...settings, dailyNotebook: 'log', dailyTemplate: 'prompt' }
    const { onConfirm } = show({
      templates: [{ id: 'prompt', title: 'Evening questions' }],
      workspaceIds: new Set(['work']),
    })
    expect(label()).toContain('Journal')
    expect(label()).toContain('Evening questions')
    expect(label()).toContain('workspace')
    expect(selected().hasAttribute('data-marked')).toBe(false)
    click(button('Create Note'))
    expect(onConfirm).toHaveBeenCalledWith({ at: now.getTime(), settings, create: true })
  })

  it('follows daily title formatting and the first match when settings point to a deleted notebook or template', () => {
    settings = {
      dailyNotebook: 'gone',
      dailyTemplate: 'missing',
      dailyTitleFormat: 'weekdayDayMonthYear',
    }
    const title = 'Wednesday 31 January 2024'
    show({
      notes: [today, { ...today, id: 'b', title, bookId: 'log' }, { ...today, id: 'c', title }],
      workspaceIds: new Set(['log']),
    })
    expect(label()).toContain(title)
    expect(label()).toContain('Journal')
    expect(label()).toContain('2 matches')
    expect(label()).not.toContain('workspace')
    expect(label()).not.toContain('missing')
    expect(selected().hasAttribute('data-marked')).toBe(true)
    expect(document.querySelectorAll('[data-marked]')).toHaveLength(1)
  })

  it('keeps existing notes available in read-only mode and disables creation, including after sync', () => {
    const { onConfirm } = show({ editing: false })
    click(button('Open Note'))
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ create: false }))
    const stale = show({ editing: false, notes: [] })
    expect(label()).toContain('read-only')
    expect(button('Create Note').disabled).toBe(true)
    click(button('Create Note'))
    press('Enter')
    expect(stale.onConfirm).not.toHaveBeenCalled()
    act(() => {
      document.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
    })
    expect(stale.onCancel).toHaveBeenCalledOnce()
  })

  it('does not turn a pending Open click into Create if sync removes the entry', () => {
    show()
    const open = button('Open Note')
    const { onConfirm } = show({ notes: [] })
    expect(open.isConnected).toBe(false)
    click(open)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(button('Create Note')).toBeDefined()
  })

  it('does not redirect a pending click to a different first match after sync', () => {
    const other = { ...today, id: 'b', bookId: 'log' }
    show({ notes: [today, other], workspaceIds: new Set(['work']) })
    const open = button('Open Note')
    const { onConfirm } = show({ notes: [other, today], workspaceIds: new Set(['work']) })
    expect(label()).toContain('workspace')
    expect(open.isConnected).toBe(false)
    click(open)
    expect(onConfirm).not.toHaveBeenCalled()
    click(button('Open Note'))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('refreshes a pending Create action when the displayed template or destination disappears', () => {
    settings = { ...settings, dailyNotebook: 'log', dailyTemplate: 'daily' }
    show({ notes: [], templates: [{ id: 'daily', title: 'Questions' }] })
    const fromTemplate = button('Create Note')
    const withoutTemplate = show({ notes: [] })
    click(fromTemplate)
    expect(withoutTemplate.onConfirm).not.toHaveBeenCalled()
    const inNotebook = button('Create Note')
    const withoutBook = show({ notes: [], books: [] })
    click(inNotebook)
    expect(withoutBook.onConfirm).not.toHaveBeenCalled()
    click(button('Create Note'))
    expect(withoutBook.onConfirm).toHaveBeenCalledOnce()
  })

  it('names the notebook and template for assistive technology and preserves their full names', () => {
    settings = { ...settings, dailyNotebook: 'log', dailyTemplate: 'prompt' }
    const name = 'Personal ' + 'Notebook '.repeat(40)
    const title = 'Daily reflection '.repeat(30)
    show({ notes: [], books: [{ id: 'log', name }], templates: [{ id: 'prompt', title }] })
    const target = document.querySelector('.daily-calendar-target')!
    expect(target.textContent).toContain('Notebook')
    expect(target.textContent).toContain('Template')
    expect(Array.from(target.querySelectorAll('bdi'), (el) => el.title)).toEqual([name, title])
  })

  it('moves the Today marker at local midnight without changing a pending choice', () => {
    vi.useRealTimers()
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      now: new Date(2024, 0, 31, 23, 59, 59, 990),
    })
    const { onConfirm } = show()
    expect(selected().getAttribute('aria-current')).toBe('date')
    act(() => vi.advanceTimersByTime(10))
    expect(selected().hasAttribute('aria-current')).toBe(false)
    expect(label()).toContain(today.title)
    expect(document.querySelector('[aria-current="date"]')?.textContent).toBe('1')
    expect(button('Open Note').disabled).toBe(false)
    press('t')
    expect(selected().getAttribute('aria-current')).toBe('date')
    expect(label()).toContain('2024-02-01')
    expect(onConfirm).not.toHaveBeenCalled()
    act(() => root?.unmount())
    root = undefined
    expect(vi.getTimerCount()).toBe(0)
  })

  it('refreshes Today after waking or returning to the window, preserving explicit date navigation', () => {
    const { onConfirm } = show({ notes: [] })
    press('ArrowLeft')
    vi.setSystemTime(new Date(2024, 2, 4, 1, 30))
    act(() => window.dispatchEvent(new Event('focus')))
    expect(label()).toContain('2024-01-30')
    press('t')
    expect(label()).toContain('2024-03-04')
    vi.setSystemTime(new Date(2024, 2, 6, 8, 9))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    click(button('Today'))
    expect(label()).toContain('2024-03-06')
    expect(onConfirm).not.toHaveBeenCalled()
    click(button('Create Note'))
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      at: new Date(2024, 2, 6, 8, 9).getTime(),
      settings,
      create: true,
    })
  })

  it('keeps the chosen date when clocks skip an hour and preserves the repeated hour for today', () => {
    const zone = process.env['TZ']
    try {
      process.env['TZ'] = 'America/New_York'
      vi.setSystemTime(new Date(2024, 2, 9, 2, 30))
      const { onConfirm } = show({ notes: [] })
      press('ArrowRight')
      click(button('Create Note'))
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ at: new Date(2024, 2, 10, 12).getTime() }),
      )
      act(() => root?.render(null))
      const repeated = Date.UTC(2024, 10, 3, 6, 30)
      vi.setSystemTime(repeated)
      const fall = show({ notes: [] })
      click(button('Create Note'))
      expect(fall.onConfirm).toHaveBeenCalledWith(expect.objectContaining({ at: repeated }))
    } finally {
      if (zone === undefined) delete process.env['TZ']
      else process.env['TZ'] = zone
    }
  })

  it('jumps across gaps to existing entries by button and keyboard without opening or creating', () => {
    settings = { ...settings, dailyNotebook: 'log' }
    const older = { id: 'older', title: '2022-09-28', bookId: 'log' }
    const later = { id: 'later', title: '2024-02-29', bookId: 'log' }
    const { onConfirm } = show({
      notes: [today, later, older, { ...today, title: '2024-01-30' }, { ...older, id: 'copy' }],
      editing: false,
    })
    expect(button('Previous Entry').getAttribute('aria-keyshortcuts')).toBe('Alt+ArrowLeft')
    expect(button('Previous Entry').title).toContain(older.title)
    expect(button('Next Entry').title).toContain(later.title)
    press('ArrowLeft', { altKey: true, isComposing: true })
    press('ArrowRight', { altKey: true, shiftKey: true })
    expect(selected().getAttribute('aria-current')).toBe('date')
    click(button('Previous Entry'))
    expect(label()).toContain(older.title)
    expect(label()).toContain('2 matches')
    expect(button('Previous Entry').disabled).toBe(true)
    expect(document.activeElement).toBe(selected())
    press('ArrowRight', { altKey: true })
    expect(label()).toContain(later.title)
    expect(button('Next Entry').disabled).toBe(true)
    expect(document.activeElement).toBe(selected())
    press('ArrowRight', { altKey: true })
    expect(label()).toContain(later.title)
    press('ArrowLeft', { altKey: true })
    expect(label()).toContain(older.title)
    expect(onConfirm).not.toHaveBeenCalled()
    press('Enter')
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      at: new Date(2022, 8, 28, 23, 45, 1, 150).getTime(),
      settings,
      create: false,
    })
  })

  it('updates entry destinations on sync and shows no shortcuts for a notebook without entries', () => {
    const later = { ...today, title: '2024-02-01' }
    show({ notes: [later] })
    expect(button('Next Entry').disabled).toBe(false)
    show({ notes: [] })
    expect(button('Next Entry')).toBeUndefined()
    press('ArrowRight', { altKey: true })
    expect(selected().getAttribute('aria-current')).toBe('date')
    show({ notes: [{ ...today, title: '2024-01-30' }] })
    expect(button('Next Entry').disabled).toBe(true)
    expect(button('Previous Entry').disabled).toBe(false)
  })

  it('reuses the daily index when navigating across months and years in a large library', () => {
    let reads = 0
    const notes = Array.from({ length: 10000 }, (_, i) => ({
      id: 'note-' + i,
      bookId: null,
      get title() {
        reads++
        return 'other'
      },
    }))
    show({ notes })
    expect(reads).toBe(notes.length)
    press('ArrowLeft')
    press('ArrowUp')
    expect(reads).toBe(notes.length)
    press('PageUp')
    press('PageUp', { shiftKey: true })
    press('t')
    expect(reads).toBe(notes.length)
  })
})
