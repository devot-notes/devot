// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiffBlock, HistoryEntry } from '../../core'
import { DAY_MS } from '../../core/time'
import { settle } from '../../../tests/support/render-hook'
import type { Core } from './core-client'
import { historyChanged } from './historyChanges'
import { RevisionHistory } from './RevisionHistory'
import { writeClipboardText } from './clipboard'

vi.mock('./clipboard', () => ({
  writeClipboardText: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const version = (id: string, at: number): HistoryEntry => ({
  id,
  kind: 'body',
  at,
  length: 10,
  change: 2,
  merge: false,
})

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function fakeCore() {
  const lists: ReturnType<typeof deferred<HistoryEntry[]>>[] = []
  const diffs: { id: string; answer: ReturnType<typeof deferred<DiffBlock[]>> }[] = []
  const restores: ReturnType<typeof deferred<Uint8Array>>[] = []
  const core = {
    headlines: vi.fn<() => Promise<Record<string, string>>>(() => Promise.resolve({})),
    history: vi.fn<() => Promise<HistoryEntry[]>>(() => {
      const answer = deferred<HistoryEntry[]>()
      lists.push(answer)
      return answer.promise
    }),
    compareRevision: vi.fn<(note: string, id: string) => Promise<DiffBlock[]>>((_note, id) => {
      const answer = deferred<DiffBlock[]>()
      diffs.push({ id, answer })
      return answer.promise
    }),
    revisionText: vi.fn<(note: string, version: string) => Promise<string>>(),
    restoreRevision: vi.fn<() => Promise<Uint8Array>>(() => {
      const answer = deferred<Uint8Array>()
      restores.push(answer)
      return answer.promise
    }),
  }
  return { core, lists, diffs, restores }
}

let root: Root | undefined
let host: HTMLElement
afterEach(() => {
  vi.mocked(writeClipboardText).mockClear()
  act(() => root?.unmount())
  root = undefined
  host?.remove()
})

type Props = Parameters<typeof RevisionHistory>[0]
function render(props: Props) {
  if (!root) {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  }
  act(() => root!.render(<RevisionHistory {...props} />))
}

const base = (core: unknown, extra: Partial<Props> = {}): Props => ({
  core: core as Core,
  noteId: 'n',
  title: 'Note',
  books: [],
  inline: true,
  onRestore: () => {},
  ...extra,
})

const rows = () => [...host.querySelectorAll('.history-row')].map((row) => row.textContent)
const diffText = () => host.querySelector('.diff')?.textContent ?? ''

describe('the inline revision history', () => {
  it('fetches nothing while hidden and reads the versions again each time it shows', async () => {
    const { core } = fakeCore()
    render(base(core, { shown: false }))
    await settle()
    expect(core.history).not.toHaveBeenCalled()
    render(base(core, { shown: true }))
    expect(core.history).toHaveBeenCalledTimes(1)
    render(base(core, { shown: false }))
    render(base(core, { shown: true }))
    expect(core.history).toHaveBeenCalledTimes(2)
  })

  it('reads the versions again when the note is saved and drops the older answer', async () => {
    const { core, lists } = fakeCore()
    render(base(core, { updatedAt: 1 }))
    render(base(core, { updatedAt: 2 }))
    expect(core.history).toHaveBeenCalledTimes(2)
    lists[1]!.resolve([version('new', 2_000), version('old', 1_000)])
    await settle()
    lists[0]!.resolve([version('old', 1_000)])
    await settle()
    expect(rows()).toHaveLength(2)
  })

  it('shows only the comparison for the version picked last', async () => {
    const { core, lists, diffs } = fakeCore()
    render(base(core))
    lists[0]!.resolve([version('b', 2_000), version('a', 1_000)])
    await settle()
    act(() => (host.querySelectorAll('.history-row')[1] as HTMLElement).click())
    expect(diffs.map((d) => d.id)).toEqual(['b', 'a'])
    diffs[1]!.answer.resolve([{ kind: 'added', text: 'from a' }])
    await settle()
    diffs[0]!.answer.resolve([{ kind: 'added', text: 'from b' }])
    await settle()
    expect(diffText()).toContain('from a')
    expect(diffText()).not.toContain('from b')
  })

  it('restores once, then reads the versions again; a restore answered after unmount does nothing', async () => {
    const { core, lists, diffs, restores } = fakeCore()
    const onRestore = vi.fn<(update: Uint8Array) => void>()
    render(base(core, { onRestore }))
    lists[0]!.resolve([version('a', 1_000)])
    await settle()
    diffs[0]!.answer.resolve([{ kind: 'removed', text: 'gone' }])
    await settle()
    const restore = [...host.querySelectorAll('button')].find(
      (button) => !button.disabled && button.closest('.confirm-actions'),
    )!
    act(() => restore.click())
    act(() => restore.click())
    expect(core.restoreRevision).toHaveBeenCalledTimes(1)
    restores[0]!.resolve(new Uint8Array([1]))
    await settle()
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(core.history).toHaveBeenCalledTimes(2)

    lists[1]!.resolve([version('a', 1_000)])
    await settle()
    diffs.at(-1)!.answer.resolve([{ kind: 'removed', text: 'gone' }])
    await settle()
    const onClose = vi.fn<() => void>()
    render(base(core, { onRestore, onClose, inline: true }))
    act(() => restore.click())
    act(() => root!.unmount())
    root = undefined
    restores[1]!.resolve(new Uint8Array([2]))
    await settle()
    expect(onClose).not.toHaveBeenCalled()
  })
})

it('updates history and comparison after a matching merge even when updatedAt is unchanged', async () => {
  const { core, lists, diffs } = fakeCore()
  render(base(core, { updatedAt: 1 }))
  lists[0]!.resolve([version('previous', 1)])
  await settle()
  act(() => historyChanged(['another']))
  expect(lists).toHaveLength(1)
  act(() => historyChanged(['n']))
  expect(lists).toHaveLength(2)
  expect(diffs).toHaveLength(2)
  diffs[1]!.answer.resolve([{ kind: 'added', text: 'after merge' }])
  diffs[0]!.answer.resolve([{ kind: 'added', text: 'outdated' }])
  await settle()
  expect(diffText()).toContain('after merge')
  act(() => historyChanged())
  expect(lists).toHaveLength(3)
  render(base(core, { shown: false }))
  act(() => historyChanged())
  expect(lists).toHaveLength(3)
})

const search = (text: string) =>
  act(() => {
    const input = host.querySelector<HTMLInputElement>('input[type=search]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const filter = (kind: string) =>
  act(() => {
    const field = host.querySelector('select')!
    field.value = kind
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })
const listKey = (key: string) =>
  act(() => {
    host
      .querySelector('.history-list')!
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })
const restoreButton = () =>
  [...host.querySelectorAll<HTMLButtonElement>('.confirm-actions button')].find(
    (button) => button.textContent === 'Restore',
  )!

it('opens a merge directly at the saved local version and only restores on request', async () => {
  const { core, lists, diffs, restores } = fakeCore()
  render(base(core, { mergeRevisionId: 'local' }))
  lists[0]!.resolve([
    ...Array.from({ length: 81 }, (_, i) => version(String(i), 1000 - i)),
    { ...version('local', 500), merge: true } as HistoryEntry,
    { ...version('older', 100), merge: true } as HistoryEntry,
  ])
  await settle()
  expect(diffs.map((d) => d.id)).toEqual(['local'])
  expect(host.querySelector('[aria-selected=true]')?.textContent).toContain('Before a merge')
  diffs[0]!.answer.resolve([{ kind: 'added', text: 'from the other device' }])
  await settle()
  expect(diffText()).toContain('from the other device')
  expect(core.restoreRevision).not.toHaveBeenCalled()
  act(() => restoreButton().click())
  expect(core.restoreRevision).toHaveBeenCalledWith('n', 'local')
  restores[0]!.resolve(new Uint8Array([3]))
  await settle()
})

it('never substitutes an unrelated version if the requested merge is missing', async () => {
  const { core, lists, diffs } = fakeCore()
  render(base(core, { mergeRevisionId: 'gone' }))
  lists[0]!.resolve([version('newest', 300), version('gone', 100)])
  await settle()
  expect(diffs).toHaveLength(0)
  expect(restoreButton().disabled).toBe(true)
  expect(host.querySelector('[aria-selected=true]')).toBeNull()
  expect(host.textContent).toContain('no longer available')
  listKey('Home')
  expect(diffs.map((d) => d.id)).toEqual(['newest'])
})

it('limits mounted history rows while keeping keyboard access to every version', async () => {
  const { core, lists, diffs } = fakeCore()
  render(base(core))
  lists[0]!.resolve(Array.from({ length: 10001 }, (_, i) => version(String(i), 10001 - i)))
  await settle()
  expect(rows().length).toBeLessThanOrEqual(100)
  const list = host.querySelector('.history-list')!
  const selected = () => host.querySelector('[role=option][aria-selected=true]')!
  expect(selected().getAttribute('aria-setsize')).toBe('10001')
  listKey('End')
  expect(selected().getAttribute('aria-posinset')).toBe('10001')
  expect(list.getAttribute('aria-activedescendant')).toBe(selected().id)
  expect(diffs.at(-1)?.id).toBe('10000')
  listKey('PageUp')
  expect(Number(selected().getAttribute('aria-posinset'))).toBeLessThan(10000)
  listKey('Home')
  expect(selected().getAttribute('aria-posinset')).toBe('1')
  expect(core.history).toHaveBeenCalledTimes(1)
})

it('filters by event type, local date and visible descriptions without loading other version bodies', async () => {
  const { core, lists, diffs } = fakeCore()
  render(base(core))
  const at = new Date(2026, 10, 17, 12).getTime()
  lists[0]!.resolve([
    { kind: 'title', id: 'c', value: 'Project CAFÉ', at },
    { ...version('b', at), ai: true } as HistoryEntry,
    { ...version('a', at - DAY_MS), merge: true } as HistoryEntry,
  ])
  await settle()
  search('2026-11-17 cafe\u0301')
  expect(rows()).toHaveLength(1)
  expect(rows()[0]).toContain('Project')
  expect(diffs).toHaveLength(0)
  filter('body')
  expect(rows()).toEqual([])
  expect(host.textContent).toContain('No matching')
  search('')
  expect(rows()).toHaveLength(2)
  expect(diffs.at(-1)?.id).toBe('b')
  filter('merge')
  expect(diffs.at(-1)?.id).toBe('a')
  filter('ai')
  expect(diffs.at(-1)?.id).toBe('b')
  filter('details')
  expect(rows()).toHaveLength(1)
  expect(host.querySelector('.diff')).toBeNull()
  expect(restoreButton().disabled).toBe(true)
  expect(core.history).toHaveBeenCalledTimes(1)
})

it('requires a fresh list and comparison before restoring when the pane reopens or refreshes', async () => {
  const { core, lists, diffs } = fakeCore()
  const props = base(core)
  render(props)
  const entries = [version('a', 300)]
  const delta: DiffBlock[] = [{ kind: 'added', text: 'now' }]
  lists[0]!.resolve(entries)
  await settle()
  diffs[0]!.answer.resolve(delta)
  await settle()
  expect(restoreButton().disabled).toBe(false)
  render({ ...props, shown: false })
  render(props)
  expect(restoreButton().disabled).toBe(true)
  diffs.at(-1)!.answer.resolve(delta)
  await settle()
  expect(restoreButton().disabled).toBe(true)
  lists.at(-1)!.resolve(entries)
  await settle()
  expect(restoreButton().disabled).toBe(false)
  act(() => historyChanged(['n']))
  diffs.at(-1)!.answer.resolve(delta)
  await settle()
  expect(restoreButton().disabled).toBe(true)
  lists.at(-1)!.resolve([])
  await settle()
  expect(rows()).toHaveLength(0)
  expect(core.restoreRevision).not.toHaveBeenCalled()
})

it('clears another note’s entries before a new list has arrived, including errors', async () => {
  const { core, lists, diffs } = fakeCore()
  render(base(core))
  lists[0]!.resolve([version('a', 300)])
  await settle()
  diffs[0]!.answer.resolve([{ kind: 'added', text: 'Private' }])
  await settle()
  render(base(core, { noteId: 'other' }))
  expect(rows()).toEqual([])
  expect(diffText()).toBe('')
  expect(diffs).toHaveLength(1)
  lists[1]!.reject(new Error('E_STORAGE'))
  await settle()
  const retry = host.querySelector<HTMLButtonElement>('[role=alert] button')!
  act(() => retry.click())
  expect(core.history).toHaveBeenCalledTimes(3)
})

const historyButton = (name: string) =>
  [...host.querySelectorAll('button')].find(
    (button) => button.textContent === name || button.getAttribute('aria-label') === name,
  )!
async function review(blocks: DiffBlock[], readOnly = false) {
  const data = fakeCore()
  render(base(data.core, { readOnly }))
  data.lists[0]!.resolve([version('b', 200), version('a', 100)])
  await settle()
  data.diffs[0]!.answer.resolve(blocks)
  await settle()
  return data
}

it('walks changed passages and copies just the original lines, including empty lines, in read-only history', async () => {
  const { core } = await review(
    [
      { kind: 'added', text: 'new' },
      { kind: 'same', text: 'unchanged' },
      { kind: 'skipped', count: 32 },
      { kind: 'removed', text: '  old *Markdown*' },
      { kind: 'removed', text: '' },
      { kind: 'removed', text: 'end  ' },
      { kind: 'added', text: 'replacement' },
      { kind: 'same', text: 'other' },
      { kind: 'removed', text: 'elsewhere' },
    ],
    true,
  )
  expect(restoreButton().disabled).toBe(true)
  expect(historyButton('Copy Original Lines').disabled).toBe(true)
  act(() => historyButton('Next change').click())
  expect(host.querySelector('.diff-line[data-current] del')?.textContent).toBe('  old *Markdown*')
  await act(async () => historyButton('Copy Original Lines').click())
  expect(writeClipboardText).toHaveBeenCalledWith('  old *Markdown*\n\nend  ')
  expect(core.revisionText).not.toHaveBeenCalled()
  act(() => historyButton('Previous change').click())
  expect(historyButton('Previous change').disabled).toBe(true)
  expect(core.restoreRevision).not.toHaveBeenCalled()
})

it('loads the complete version only on demand and discards a late clipboard read after picking another version', async () => {
  const { core } = await review([{ kind: 'removed', text: 'part' }])
  const stale = deferred<string>()
  core.revisionText.mockReturnValueOnce(stale.promise)
  act(() => historyButton('Copy Version').click())
  expect(core.revisionText).toHaveBeenCalledWith('n', 'b')
  listKey('End')
  stale.resolve('do not copy')
  await settle()
  expect(writeClipboardText).not.toHaveBeenCalled()
})

it('handles a refused clipboard write without losing the selected version and allows another attempt', async () => {
  const { core } = await review([{ kind: 'added', text: 'new' }])
  core.revisionText.mockResolvedValue('full\nbody\n')
  vi.mocked(writeClipboardText).mockRejectedValueOnce(new Error())
  await act(async () => historyButton('Copy Version').click())
  expect(host.querySelector('[role=alert]')).not.toBeNull()
  await act(async () => historyButton('Copy Version').click())
  expect(writeClipboardText).toHaveBeenLastCalledWith('full\nbody\n')
  expect(host.querySelector('[role=alert]')).toBeNull()
  expect(core.compareRevision).toHaveBeenCalledTimes(1)
})

it('keeps very large comparisons bounded without clipping a copied change or hiding the next one', async () => {
  const lines = Array.from({ length: 5000 }, (_, i) => ({
    kind: 'removed' as const,
    text: String(i),
  }))
  await review([
    ...lines,
    { kind: 'same', text: 'between' },
    { kind: 'added', text: 'last change' },
  ])
  expect(host.querySelectorAll('.diff-line').length).toBeLessThanOrEqual(250)
  act(() => historyButton('Next page of changes').click())
  expect(host.querySelector('.diff-line del')?.textContent).not.toBe('0')
  await act(async () => historyButton('Copy Original Lines').click())
  expect(writeClipboardText).toHaveBeenCalledWith(lines.map((line) => line.text).join('\n'))
  act(() => historyButton('Next change').click())
  expect(host.querySelector('.diff-line[data-current] ins')?.textContent).toBe('last change')
  act(() => historyButton('Previous change').click())
  expect(host.querySelector('.diff-line del')?.textContent).toBe('0')
})

it('counts folded context on both sides of a change and preserves a removed blank line', async () => {
  await review([
    { kind: 'removed', text: 'old' },
    { kind: 'added', text: 'new' },
    { kind: 'added', text: 'extra' },
    { kind: 'skipped', count: 20 },
    { kind: 'same', text: 'common' },
    { kind: 'removed', text: '' },
    { kind: 'same', text: 'common' },
    { kind: 'removed', text: 'two' },
    { kind: 'removed', text: 'original rows' },
    { kind: 'added', text: 'now' },
  ])
  act(() => historyButton('Next change').click())
  expect(host.querySelector('.history-lines')?.textContent).toContain('Version L23')
  await act(async () => historyButton('Copy Original Lines').click())
  expect(writeClipboardText).toHaveBeenCalledWith('\n')
  act(() => historyButton('Next change').click())
  const position = host.querySelector('.history-lines')?.textContent
  expect(position).toContain('Version L25–26')
  expect(position).toContain('Now L25')
})
