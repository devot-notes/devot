// @vitest-environment happy-dom
import { act, type RefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { EditorState } from '@codemirror/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteCounts, type NoteCounts } from '../../../core/noteCounts'
import { noteFrontMatter, noteTally, type NoteTally } from '../../../core/noteFacts'
import { settle } from '../../../../tests/support/render-hook'
import type { EditorHandle } from '../editor/handle'
import type { Core } from '../core-client'
import { COUNTS_DEBOUNCE_MS, CountsPacer, type EditorCounts } from '../editor/counts'
import { NOTES_LOADED } from '../externalChanges'
import { tallyNote } from '../noteTally'
import { textStore } from '../textStore'
import { setSectionOpen } from './infoCard'
import { requestNoteInfo } from './command'
import { LiveNoteInfoSummary, NoteInfoSummary } from './NoteInfoSummary'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', true))
vi.mock('../icons/Icon', () => ({ Icon: () => null }))

const info = {
  noteId: '0192a6f0-0000-7000-8000-00000000000a',
  createdAt: new Date(2026, 9, 13, 1, 43, 54).getTime(),
  updatedAt: Date.now() - 5 * 60_000,
}

// The worker's calls, run here: the summary counts what the core counts.
const core = {
  noteTally: vi.fn<(markdown: string) => Promise<NoteTally>>((markdown) =>
    Promise.resolve(noteTally(markdown)),
  ),
  noteCounts: vi.fn<(markdown: string) => Promise<NoteCounts>>((markdown) =>
    Promise.resolve(noteCounts(markdown)),
  ),
  noteFrontMatter: (head: string) => Promise.resolve(noteFrontMatter(head, undefined, 'Untitled')),
  backlinks: vi.fn<(id: string) => Promise<{ id: string; title: string }[]>>(() =>
    Promise.resolve([{ id: 'b', title: 'Plan' }]),
  ),
  mentions: vi.fn<(id: string) => Promise<{ id: string; title: string; excerpt: string }[]>>(() =>
    Promise.resolve([
      {
        id: 'm',
        title: 'Diary',
        excerpt: 'the plan',
        check: { targetId: info.noteId, at: 26, title: 'Plan', bodyVersion: 13 },
        highlight: { from: 4, to: 8 },
      },
    ]),
  ),
  undoMention: vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array()),
  linkMention: vi.fn<(source: string, target: string) => Promise<Uint8Array>>(() =>
    Promise.resolve(new Uint8Array()),
  ),
  headlines: () => Promise.resolve({}),
} as unknown as Core

let root: Root | undefined

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const render = (markdown: string) =>
  act(() =>
    root!.render(
      <NoteInfoSummary core={core} info={info} markdown={markdown} onOpenNote={() => {}} />,
    ),
  )

async function show(markdown: string) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  render(markdown)
  await settle()
  await settle()
  return host.querySelector<HTMLButtonElement>('.note-summary')!
}

describe('the note summary', () => {
  it('lists what the note has, and says it opens Note Info', async () => {
    const summary = await show('---\ntitle: Plan\nauthor: me\n---\n\n- [x] done\n- [ ] two words\n')
    expect(summary.textContent).toBe('1/2 · 2 properties · 1 backlink · 3 words')
    expect(summary.querySelector('.note-summary-words')?.textContent).toBe(' · 3 words')
    expect(summary.getAttribute('aria-label')).toBe(`Note info: ${summary.textContent}`)
    expect(summary.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the card with the keyboard in it, and Escape gives the keyboard back', async () => {
    const summary = await show('Some words here')
    act(() => summary.click())
    const card = document.querySelector('.note-info-card')
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(card)
    act(() => {
      card?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('.note-info-card')).toBeNull()
    expect(document.activeElement).toBe(summary)
  })

  it('closes when the summary is clicked again', async () => {
    const summary = await show('Some words here')
    act(() => summary.click())
    act(() => summary.click())
    expect(document.querySelector('.note-info-card')).toBeNull()
  })

  it('forgets an open card once the inspector takes it, so it does not come back unasked', async () => {
    const summary = await show('Some words here')
    act(() => summary.click())
    const panel = document.createElement('div')
    document.body.append(panel)
    const renderWith = (inspectorPanel: HTMLElement | null) =>
      act(() =>
        root!.render(
          <NoteInfoSummary
            core={core}
            info={info}
            markdown="Some words here"
            inspectorPanel={inspectorPanel}
            onOpenNote={() => {}}
          />,
        ),
      )
    renderWith(panel)
    expect(panel.querySelector('.inspector-info')).not.toBeNull()
    renderWith(null)
    expect(document.querySelector('.note-info-card')).toBeNull()
    expect(summary.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens and closes from View > Note Info, once for a key that reaches the menu too', async () => {
    const summary = await show('Some words here')
    act(() => requestNoteInfo())
    expect(document.querySelector('.note-info-card')).not.toBeNull()
    // The menu item's echo of the same key press.
    act(() => {
      window.dispatchEvent(new CustomEvent('devot:note-info'))
    })
    expect(document.querySelector('.note-info-card')).not.toBeNull()
    act(() => requestNoteInfo())
    expect(document.querySelector('.note-info-card')).toBeNull()
    expect(document.activeElement).toBe(summary)
  })

  it('asks for the backlinks again as the card opens', async () => {
    const summary = await show('Some words here')
    const asked = vi.mocked(core.backlinks).mock.calls.length
    act(() => summary.click())
    await settle()
    expect(vi.mocked(core.backlinks).mock.calls.length).toBe(asked + 1)
  })

  it('looks for unlinked mentions only while the card is open', async () => {
    const summary = await show('Some words here')
    expect(core.mentions).not.toHaveBeenCalled()
    act(() => summary.click())
    await settle()
    expect(core.mentions).toHaveBeenCalledWith(info.noteId)
    expect(document.querySelector('.note-info-mention')?.textContent).toContain('the plan')
  })

  it('pauses mention search and headline reads while a visited info tab is hidden', async () => {
    const panel = document.createElement('div')
    document.body.append(panel)
    root = createRoot(document.createElement('div'))
    const backend = {
      ...core,
      backlinks: vi.fn<() => Promise<{ id: string; title: string }[]>>(async () => [
        { id: 'b', title: '' },
      ]),
      mentions: vi.fn<() => Promise<{ id: string; title: string; excerpt: string }[]>>(async () => [
        { id: 'm', title: '', excerpt: 'Plan' },
      ]),
      headlines: vi.fn<() => Promise<Record<string, string>>>(async () => ({
        b: 'Backlink',
        m: 'Mention',
      })),
    }
    const showInfo = async (shown: boolean) => {
      act(() =>
        root!.render(
          <NoteInfoSummary
            core={backend as unknown as Core}
            info={info}
            markdown="Plan"
            inspectorPanel={panel}
            inspectorInfoVisible={shown}
            onOpenNote={() => {}}
          />,
        ),
      )
      await settle()
    }
    await showInfo(true)
    const card = panel.querySelector('.inspector-info')
    expect(card).not.toBeNull()
    expect(backend.mentions).toHaveBeenCalledTimes(1)
    expect(backend.headlines).toHaveBeenCalledTimes(2)
    await showInfo(false)
    window.dispatchEvent(new Event(NOTES_LOADED))
    await settle()
    expect(backend.mentions).toHaveBeenCalledTimes(1)
    expect(backend.headlines).toHaveBeenCalledTimes(2)
    await showInfo(true)
    expect(panel.querySelector('.inspector-info')).toBe(card)
    expect(backend.mentions).toHaveBeenCalledTimes(2)
    expect(backend.headlines).toHaveBeenCalledTimes(4)
  })

  it('does not run the full-text search for a collapsed mentions section', async () => {
    setSectionOpen('mentions', false)
    try {
      const summary = await show('Draft')
      act(() => summary.click())
      await settle()
      expect(core.mentions).not.toHaveBeenCalled()
      const title = [...document.querySelectorAll<HTMLButtonElement>('.note-info-caption')].find(
        (item) => item.textContent?.includes('Unlinked Mentions'),
      )!
      act(() => title.click())
      await settle()
      expect(core.mentions).toHaveBeenCalledTimes(1)
      act(() => title.click())
      window.dispatchEvent(new Event(NOTES_LOADED))
      await settle()
      expect(core.mentions).toHaveBeenCalledTimes(1)
    } finally {
      setSectionOpen('mentions', true)
    }
  })

  it('retries failed relationship queries instead of reporting no results or waiting forever', async () => {
    const summary = await show('Draft')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.mocked(core.mentions).mockRejectedValueOnce(new Error('E_TEST'))
    vi.mocked(core.backlinks).mockRejectedValueOnce(new Error('E_TEST'))
    act(() => summary.click())
    await settle()
    const retry = document.querySelectorAll<HTMLButtonElement>('.note-info-retry')
    expect(retry).toHaveLength(2)
    act(() => retry.forEach((button) => button.click()))
    await settle()
    expect(document.querySelectorAll('.note-info-retry')).toHaveLength(0)
    expect(document.querySelectorAll('.note-info-link')).toHaveLength(2)
  })

  it('disables repeated mention linking while saving and shows a recoverable error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let fail!: (error: Error) => void
    vi.mocked(core.linkMention).mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject
      }),
    )
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        <NoteInfoSummary
          core={core}
          info={info}
          markdown="Draft"
          canLinkMentions
          inline
          onOpenNote={() => {}}
        />,
      ),
    )
    await settle()
    const button = () => host.querySelector<HTMLButtonElement>('.note-info-mention-link')!
    act(() => button().click())
    expect(button().disabled).toBe(true)
    act(() => button().click())
    expect(core.linkMention).toHaveBeenCalledTimes(1)
    await act(async () => fail(new Error('E_TEST')))
    await settle()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not link')
    expect(button().disabled).toBe(false)
    act(() => button().click())
    await settle()
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('links a mention only where notes can change, then asks for mentions and backlinks again', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        <NoteInfoSummary
          core={core}
          info={info}
          markdown="x"
          onOpenNote={() => {}}
          canLinkMentions
        />,
      ),
    )
    await settle()
    act(() => document.querySelector<HTMLButtonElement>('.note-summary')!.click())
    await settle()
    expect(host.querySelector('.note-info-excerpt mark')?.textContent).toBe('plan')
    const mentions = vi.mocked(core.mentions).mock.calls.length
    const backlinks = vi.mocked(core.backlinks).mock.calls.length
    vi.mocked(core.mentions).mockReturnValueOnce(new Promise(() => {}))
    act(() => document.querySelector<HTMLButtonElement>('.note-info-mention-link')!.click())
    await settle()
    expect(core.linkMention).toHaveBeenCalledWith('m', info.noteId, {
      targetId: info.noteId,
      at: 26,
      title: 'Plan',
      bodyVersion: 13,
    })
    // A slow refresh must not leave a second Link action for the already linked note.
    expect(document.querySelector('.note-info-mention-link')).toBeNull()
    expect(vi.mocked(core.mentions).mock.calls.length).toBe(mentions + 1)
    expect(vi.mocked(core.backlinks).mock.calls.length).toBe(backlinks + 1)
    const undo = host.querySelector<HTMLButtonElement>('.note-info-undo button')!
    expect(undo.textContent).toBe('Undo')
    expect(undo.parentElement?.textContent).toContain('Diary')
    act(() => undo.focus())
    const caption = undo.closest('.note-info-section')?.querySelector('.note-info-caption')
    await act(async () => undo.click())
    expect(document.activeElement).toBe(caption)
    expect(core.undoMention).toHaveBeenCalledWith('m', info.noteId, 13)
    expect(host.querySelector('.note-info-undo button')).toBeNull()
    expect(host.querySelector('.note-info-mention-link')).not.toBeNull()
  })

  it('counts the note once a pause for itself and the counts footer', async () => {
    let state = EditorState.create({ doc: 'one two' })
    const reports: EditorCounts[] = []
    const pacer = new CountsPacer(
      () => state,
      (counts) => reports.push(counts),
      () => true,
      (markdown) => core.noteCounts(markdown),
      (markdown) => tallyNote(core, markdown),
    )
    vi.mocked(core.noteTally).mockClear()
    const summary = await show('one two')
    await vi.waitFor(() => expect(reports).toHaveLength(1))
    expect(core.noteTally).toHaveBeenCalledTimes(1)

    state = state.update({ changes: { from: 7, insert: ' three' } }).state
    pacer.changed(true)
    render(state.doc.toString())
    await vi.waitFor(() => expect(reports).toHaveLength(2), { timeout: 4 * COUNTS_DEBOUNCE_MS })
    await vi.waitFor(() => expect(summary.textContent).toBe('1 backlink \u00b7 3 words'))
    pacer.stop()
    expect(core.noteTally).toHaveBeenCalledTimes(2)
    expect(core.noteCounts).not.toHaveBeenCalled()
    expect(reports).toEqual([
      { words: 2, characters: 6, selection: null },
      { words: 3, characters: 11, selection: null },
    ])
  })

  it('counts twice a pause when the footer has no shared tally', async () => {
    const state = EditorState.create({ doc: 'one two' })
    const reports: EditorCounts[] = []
    const pacer = new CountsPacer(
      () => state,
      (counts) => reports.push(counts),
      () => true,
      (markdown) => core.noteCounts(markdown),
    )
    vi.mocked(core.noteTally).mockClear()
    await show('one two')
    await vi.waitFor(() => expect(reports).toHaveLength(1))
    pacer.stop()
    expect(core.noteTally).toHaveBeenCalledTimes(1)
    expect(core.noteCounts).toHaveBeenCalledTimes(1)
  })
})

describe('the live summary between editor frames', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })

  async function live() {
    const frames: (() => void)[] = []
    const text = textStore('Initial', (draw) => frames.push(draw))
    const paint = () =>
      act(() => {
        for (const draw of frames.splice(0)) draw()
      })
    const api = { ...core }
    const tally = vi.mocked(api.noteTally)
    const properties = vi.spyOn(api, 'noteFrontMatter')
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const select = (noteId: string) =>
      act(() =>
        root!.render(
          <LiveNoteInfoSummary
            key={noteId}
            info={{ ...info, noteId }}
            core={api}
            text={text}
            onOpenNote={() => {}}
          />,
        ),
      )
    select(info.noteId)
    await advance(0)
    tally.mockClear()
    return {
      api,
      text,
      paint,
      select,
      tally,
      properties,
      summary: () => host.querySelector('.note-summary-words')?.textContent,
    }
  }

  it('skips an obsolete tally and front matter while a frame is late, then shares the latest footer count', async () => {
    const { api, text, paint, tally, properties, summary } = await live()
    const current = 'three current words'
    text.changed(() => '---\ntitle: Old\n---\n\n' + 'draft '.repeat(33_333))
    paint()
    await advance(COUNTS_DEBOUNCE_MS - 1)
    const skipped = vi.fn<() => string>(() => 'never read')
    const latest = vi.fn<() => string>(() => current)
    text.changed(skipped)
    text.changed(latest)
    expect(latest).not.toHaveBeenCalled()
    await advance(1)
    expect(tally).not.toHaveBeenCalled()
    expect(properties).not.toHaveBeenCalled()
    expect(summary()).toContain('1 word')
    paint()
    await advance(COUNTS_DEBOUNCE_MS - 1)
    expect(tally).not.toHaveBeenCalled()
    await tallyNote(api, current)
    await advance(1)
    expect(tally).toHaveBeenCalledExactlyOnceWith(current)
    expect(summary()).toContain('3 words')
    expect(skipped).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledOnce()
  })

  it('counts a restored edit when undo makes the next frame identical to the previous one', async () => {
    const { text, paint, tally, summary } = await live()
    text.changed(() => 'two words')
    paint()
    text.changed(() => 'temporary')
    await advance(COUNTS_DEBOUNCE_MS)
    expect(tally).not.toHaveBeenCalled()
    text.changed(() => 'two words')
    paint()
    await advance(COUNTS_DEBOUNCE_MS)
    expect(tally).toHaveBeenCalledExactlyOnceWith('two words')
    expect(summary()).toContain('2 words')
  })

  it('keeps the shown count when an older reply arrives before the next frame', async () => {
    const { text, paint, tally, summary } = await live()
    let finish!: (answer: NoteTally) => void
    tally.mockReturnValueOnce(
      new Promise<NoteTally>((resolve) => {
        finish = resolve
      }),
    )
    text.changed(() => 'two words')
    paint()
    await advance(COUNTS_DEBOUNCE_MS)
    text.changed(() => 'three current words')
    await act(async () => finish(noteTally('two words')))
    expect(summary()).toContain('1 word')
    paint()
    await advance(COUNTS_DEBOUNCE_MS)
    expect(summary()).toContain('3 words')
    expect(tally).toHaveBeenCalledTimes(2)
  })

  it('does not count the old tab when its replacement text arrives before the first timer', async () => {
    const { text, paint, select, tally, summary } = await live()
    text.changed(() => 'earlier tab')
    paint()
    select('0192a6f0-0000-7000-8000-00000000000b')
    text.changed(() => 'new tab text')
    await advance(0)
    expect(tally).not.toHaveBeenCalled()
    paint()
    await advance(0)
    expect(tally).toHaveBeenCalledExactlyOnceWith('new tab text')
    expect(summary()).toContain('3 words')
  })

  it('drops a delayed retry when the summary closes', async () => {
    const { text, paint, tally } = await live()
    text.changed(() => 'two words')
    paint()
    text.changed(() => 'temporary')
    await advance(COUNTS_DEBOUNCE_MS)
    act(() => {
      root!.unmount()
      root = undefined
    })
    const later = vi.fn<() => string>(() => 'two words')
    text.changed(later)
    paint()
    await advance(COUNTS_DEBOUNCE_MS)
    expect(later).not.toHaveBeenCalled()
    expect(tally).not.toHaveBeenCalled()
  })
})

async function mountInfo(initial: string) {
  await Promise.all([
    import('../../../core/wordGoalWrite'),
    import('../../../core/propertyWrite'),
    import('../../../core/readingWidthWrite'),
  ])
  const replacePrefix = vi.fn<(from: string, to: string) => boolean>(() => true)
  const text = vi.fn<() => string>(() => initial)
  const editor = { current: { noteId: info.noteId, replacePrefix, text } }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const update = (markdown: string) =>
    act(() =>
      root!.render(
        <NoteInfoSummary
          core={core}
          info={info}
          markdown={markdown}
          editor={editor as unknown as RefObject<EditorHandle>}
          onOpenNote={() => {}}
        />,
      ),
    )
  update(initial)
  await settle()
  act(() => host.querySelector<HTMLButtonElement>('.note-summary')!.click())
  await settle()
  return { replacePrefix, text, update }
}

describe('word goals in Note Info', () => {
  const trigger = () => document.querySelector<HTMLButtonElement>('button.note-info-goal')
  const input = () => document.querySelector<HTMLInputElement>('.note-goal-editor input')!
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input(),
        value,
      )
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const key = (value: string) =>
    act(
      () =>
        void input().dispatchEvent(
          new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }),
        ),
    )

  it('accepts a localized whole number and saves once without replacing the body', async () => {
    const { replacePrefix } = await mountInfo('Draft')
    act(() => trigger()!.click())
    expect(document.activeElement).toBe(input())
    type('0')
    expect(input().getAttribute('aria-invalid')).toBe('true')
    key('Enter')
    expect(replacePrefix).not.toHaveBeenCalled()
    type('\uff11,\uff15\uff10\uff10')
    key('Enter')
    await settle()
    expect(replacePrefix).toHaveBeenCalledExactlyOnceWith('', '---\nword-goal: 1500\n---\n')
    expect(document.activeElement).toBe(trigger())
  })

  it('cancels just the edit on Escape, and can explicitly remove an existing goal', async () => {
    const { replacePrefix } = await mountInfo('---\nword-goal: 1500\n---\nDraft')
    expect(trigger()?.textContent).toContain('1,500')
    act(() => trigger()!.click())
    expect(input().value).toBe('1500')
    key('Escape')
    expect(document.activeElement).toBe(trigger())
    expect(replacePrefix).not.toHaveBeenCalled()
    act(() => trigger()!.click())
    act(() => document.querySelector<HTMLButtonElement>('.note-goal-remove')!.click())
    await settle()
    expect(replacePrefix).toHaveBeenCalledExactlyOnceWith('---\nword-goal: 1500\n---\n', '')
  })

  it('retains the draft and reports a conflict when a new header arrives during the edit', async () => {
    const { text, replacePrefix } = await mountInfo('Draft')
    act(() => trigger()!.click())
    type('350')
    text.mockReturnValue('---\ntitle: Merged\n---\nDraft')
    key('Enter')
    await settle()
    expect(replacePrefix).not.toHaveBeenCalled()
    expect(input().value).toBe('350')
    expect(document.querySelector('.note-goal-editor [role="alert"]')).not.toBeNull()
  })

  it('does not offer a Markdown goal for HTML pages', async () => {
    await mountInfo('<!doctype html>\n<html></html>')
    expect(trigger()).toBeNull()
  })
})

describe('editing properties from Note Info', () => {
  const trigger = () => document.querySelector<HTMLButtonElement>('.property-trigger')
  const field = () => document.querySelector<HTMLTextAreaElement>('.property-editor textarea')!
  function type(value: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        field(),
        value,
      )
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const key = (value: string, options: KeyboardEventInit = {}) =>
    act(() => {
      field().dispatchEvent(
        new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options }),
      )
    })

  it('keeps the draft when the properties section folds and reopens', async () => {
    const { replacePrefix } = await mountInfo('Draft')
    act(() => trigger()!.click())
    type('owner: Sam')
    const fold = document.querySelector<HTMLButtonElement>('.note-info-caption')!
    act(() => fold.click())
    expect(document.getElementById(fold.getAttribute('aria-controls')!)?.hidden).toBe(true)
    act(() => fold.click())
    expect(field().value).toBe('owner: Sam')
    expect(replacePrefix).not.toHaveBeenCalled()
  })

  it('creates the first properties on a bare note and keeps focus inside Note Info', async () => {
    const { replacePrefix } = await mountInfo('Draft')
    expect(trigger()?.textContent).toContain('Add Properties')
    act(() => trigger()!.click())
    expect(document.activeElement).toBe(field())
    type('owner: Sam')
    key('Enter', { metaKey: true, isComposing: true })
    await settle()
    expect(replacePrefix).not.toHaveBeenCalled()
    key('Enter', { metaKey: true })
    await settle()
    expect(replacePrefix).toHaveBeenCalledExactlyOnceWith('', '---\nowner: Sam\n---\n')
    expect(document.activeElement).toBe(trigger())
  })

  it('keeps malformed drafts for repair, and Escape cancels only the property editor', async () => {
    const { replacePrefix } = await mountInfo('---\nowner: Sam\n...\nBody')
    act(() => trigger()!.click())
    expect(field().value).toBe('owner: Sam')
    type('name: [')
    key('Enter', { ctrlKey: true })
    await settle()
    expect(replacePrefix).not.toHaveBeenCalled()
    expect(document.querySelector('.property-editor [role=alert]')).not.toBeNull()
    expect(field().value).toBe('name: [')
    key('Escape', { isComposing: true })
    expect(field()).not.toBeNull()
    key('Escape')
    expect(document.activeElement).toBe(trigger())
    expect(document.querySelector('.note-info-card')).not.toBeNull()
  })

  it('preserves the original prefix across remote edits and lets a writer recover the draft', async () => {
    const { replacePrefix, update } = await mountInfo('---\nowner: Sam\n...\nBody')
    act(() => trigger()!.click())
    type('owner: Jo')
    update('---\nowner: Pat\n...\nBody')
    replacePrefix.mockReturnValue(false)
    key('Enter', { ctrlKey: true })
    await settle()
    expect(replacePrefix).toHaveBeenCalledExactlyOnceWith(
      '---\nowner: Sam\n...\n',
      '---\nowner: Jo\n...\n',
    )
    expect(field().value).toBe('owner: Jo')
    expect(document.querySelector('.property-editor [role=alert]')).not.toBeNull()
    key('Escape')
    act(() => trigger()!.click())
    expect(field().value).toBe('owner: Pat')
  })

  it('makes removal explicit and does not save on a keyboard shortcut after clearing', async () => {
    const { replacePrefix } = await mountInfo('---\nowner: Sam\n---\nBody')
    act(() => trigger()!.click())
    type('')
    key('Enter', { metaKey: true })
    await settle()
    expect(replacePrefix).not.toHaveBeenCalled()
    const remove = document.querySelector<HTMLButtonElement>('.property-editor .property-remove')!
    expect(remove.textContent).toBe('Remove Properties')
    act(() => remove.click())
    await settle()
    expect(replacePrefix).toHaveBeenCalledExactlyOnceWith('---\nowner: Sam\n---\n', '')
  })

  it('keeps raw HTML documents out of Markdown-only editing', async () => {
    await mountInfo('<!doctype html>\n<html></html>')
    expect(trigger()).toBeNull()
  })
})

describe('reading width saves', () => {
  const select = () => document.querySelector<HTMLSelectElement>('.note-info-reading-width select')!
  const change = async (value: string) => {
    act(() => {
      select().focus()
      select().value = value
      select().dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
  }
  it('reports failed prefix edits without moving the focus and lets the reader try again', async () => {
    const { replacePrefix } = await mountInfo('Draft')
    replacePrefix.mockReturnValueOnce(false)
    await change('wide')
    expect(select().value).toBe('')
    expect(select().getAttribute('aria-invalid')).toBe('true')
    expect(
      document.getElementById(select().getAttribute('aria-describedby')!)?.getAttribute('role'),
    ).toBe('alert')
    expect(document.activeElement).toBe(select())
    await change('full')
    expect(replacePrefix).toHaveBeenLastCalledWith('', '---\nwidth: full\n---\n')
    expect(select().getAttribute('aria-invalid')).not.toBe('true')
  })
  it('refuses a structured width property and explains why it did not change', async () => {
    const { replacePrefix } = await mountInfo('---\nwidth:\n  print: 640\n---\nText')
    await change('wide')
    expect(replacePrefix).not.toHaveBeenCalled()
    expect(select().getAttribute('aria-invalid')).toBe('true')
  })
})
