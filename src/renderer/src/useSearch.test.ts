// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteSummary } from '../../core'
import type { SearchScope } from '../../core/search'
import type { Core } from './core-client'
import { renderHook, unmountAll } from '../../../tests/support/render-hook'
import { useSearch, useSearchRuns } from './useSearch'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', true))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  unmountAll()
  vi.useRealTimers()
})

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

function searching(core: Core | undefined, scope?: SearchScope) {
  const search = useSearch(core)
  useSearchRuns(search, { scope, inView: scope !== undefined })
  return search
}

function pendingRows() {
  let resolve!: (notes: NoteSummary[]) => void
  const promise = new Promise<NoteSummary[]>((done) => (resolve = done))
  return { promise, resolve }
}

function fakeCore(answer = (query: string) => Promise.resolve([{ id: query } as NoteSummary])) {
  const search = vi.fn<(query: string) => Promise<{ found: NoteSummary[]; capped: boolean }>>(
    async (query: string) => ({ found: await answer(query), capped: false }),
  )
  const searchByMeaning = vi.fn<(query: string, scope?: SearchScope) => Promise<NoteSummary[]>>(
    async () => [],
  )
  return { search, searchByMeaning, core: { search, searchByMeaning } as unknown as Core }
}

describe('useSearch', () => {
  it('refreshes an empty scoped search when PDF text finishes indexing without retyping', async () => {
    let notes: NoteSummary[] = []
    const { search, core } = fakeCore(async () => notes)
    const scope: SearchScope = { bookId: 'receipts', filter: null }
    const hook = renderHook((view) => searching(core, view), { props: scope })
    act(() => hook.current.setQuery('4471'))
    await advance(120)
    expect(hook.current.results?.found).toEqual([])

    notes = [{ id: 'invoice' } as NoteSummary]
    const indexed = () => window.dispatchEvent(new Event('devot:attachment-text-changed'))
    indexed()
    indexed()
    await advance(500)
    expect(search).toHaveBeenCalledTimes(2)
    expect(search).toHaveBeenLastCalledWith('4471', scope)
    expect(hook.current.results?.found).toEqual(notes)

    act(() => hook.current.setQuery(''))
    indexed()
    await advance(500)
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('runs the query on the core once typing pauses', async () => {
    const { search, core } = fakeCore()
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('a'))
    act(() => hook.current.setQuery('ab'))
    expect(search).not.toHaveBeenCalled()
    await advance(120)
    expect(search).toHaveBeenCalledExactlyOnceWith('ab', undefined)
    expect(hook.current.results?.found).toEqual([{ id: 'ab' }])
  })

  it.each(['quasar', 'title:quasar tag:space', '\u540c\u6b65\u65b9'])(
    'runs the latest indexed query %s earlier',
    async (query) => {
      const { search, core } = fakeCore()
      const hook = renderHook(searching, { props: core })
      act(() => hook.current.setQuery('qua'))
      await advance(20)
      act(() => hook.current.setQuery(query))
      await advance(30)
      expect(search).not.toHaveBeenCalled()
      await advance(20)
      expect(search).toHaveBeenCalledExactlyOnceWith(query, undefined)
      expect(hook.current.results?.search.query).toBe(query)
    },
  )

  it.each(['body:ab', '\u540c\u6b65', '-exclude', 'quasar ab', 'quasar #star'])(
    'keeps the slower debounce for %s',
    async (query) => {
      const { search, core } = fakeCore()
      const hook = renderHook(searching, { props: core })
      act(() => hook.current.setQuery(query))
      await advance(119)
      expect(search).not.toHaveBeenCalled()
      await advance(1)
      expect(search).toHaveBeenCalledExactlyOnceWith(query, undefined)
    },
  )

  it('includes a note saved during the debounce in the pending search', async () => {
    let notes: NoteSummary[] = []
    const { core, search } = fakeCore(async () => notes)
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('quasar'))
    await advance(20)
    notes = [{ id: 'saved' } as NoteSummary]
    act(() => hook.current.rerunSearch())
    expect(search).not.toHaveBeenCalled()
    await advance(20)
    expect(hook.current.results?.found).toEqual(notes)
    expect(search).toHaveBeenCalledExactlyOnceWith('quasar', undefined)
  })

  it('runs submitted search immediately without also executing the pending debounce', async () => {
    const { search, core } = fakeCore()
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('ab'))
    act(() => hook.current.submitSearch())
    expect(search).toHaveBeenCalledExactlyOnceWith('ab', undefined)
    await advance(120)
    expect(search).toHaveBeenCalledTimes(1)
    expect(hook.current.results?.search.query).toBe('ab')
  })

  it('does not hand off Return to a later refresh after the search failed', async () => {
    const { search, core } = fakeCore()
    search.mockRejectedValueOnce(new Error('failed search'))
    const hook = renderHook(searching, { props: core })
    const focus = vi.fn<() => void>()
    act(() => hook.current.setQuery('zebra'))
    act(() => hook.current.submitSearch(focus))
    await advance(0)
    act(() => hook.current.rerunSearch())
    await advance(0)
    expect(hook.current.results?.found).toEqual([{ id: 'zebra' }])
    expect(focus).not.toHaveBeenCalled()
  })

  it('retries a failed search only once when Return is pressed again', async () => {
    const { search, core } = fakeCore()
    search.mockRejectedValueOnce(new Error('failed search'))
    const hook = renderHook(searching, { props: core })
    const focus = vi.fn<() => void>()
    act(() => hook.current.setQuery('zebra'))
    await advance(120)
    act(() => hook.current.submitSearch(focus))
    act(() => hook.current.submitSearch(focus))
    await advance(120)
    expect(search).toHaveBeenCalledTimes(2)
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('does not hand off Return to the same query in a different notebook', async () => {
    const { core } = fakeCore()
    const scope: SearchScope = { bookId: 'first', filter: null }
    const hook = renderHook((view) => searching(core, view), { props: scope })
    const focus = vi.fn<() => void>()
    act(() => hook.current.setQuery('zebra'))
    act(() => hook.current.submitSearch(focus))
    hook.rerender({ bookId: 'second', filter: null })
    await advance(120)
    expect(hook.current.results?.search.scope?.bookId).toBe('second')
    expect(focus).not.toHaveBeenCalled()
  })

  it('runs a query typed before the core started once it has', async () => {
    const { search, core } = fakeCore()
    const hook = renderHook(searching, { props: undefined as Core | undefined })
    act(() => hook.current.setQuery('early'))
    await advance(120)
    hook.rerender(core)
    await advance(0)
    expect(search).toHaveBeenCalledExactlyOnceWith('early', undefined)
    expect(hook.current.results?.search.query).toBe('early')
  })

  it('does not run a pending query twice when the core starts during debounce', async () => {
    const { search, core } = fakeCore()
    const hook = renderHook(searching, { props: undefined as Core | undefined })
    act(() => hook.current.setQuery('early'))
    hook.rerender(core)
    await advance(120)
    expect(search).toHaveBeenCalledExactlyOnceWith('early', undefined)
  })

  it('drops an answer that lands after the field was cleared', async () => {
    let answer: (found: NoteSummary[]) => void = () => {}
    const { core } = fakeCore(() => new Promise((resolve) => (answer = resolve)))
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('slow'))
    await advance(120)
    act(() => hook.current.setQuery(''))
    answer([{ id: 'slow' } as NoteSummary])
    await advance(0)
    expect(hook.current.results).toBeUndefined()
  })

  it('drops superseded answers and does not start superseded queued queries', async () => {
    let answer: (found: NoteSummary[]) => void = () => {}
    const { core, search, searchByMeaning } = fakeCore((query: string) =>
      query === 'slow'
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve([{ id: query } as NoteSummary]),
    )
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('slow'))
    await advance(120)
    act(() => hook.current.setQuery('queued'))
    await advance(120)
    act(() => hook.current.setQuery('ab'))
    answer([{ id: 'slow' } as NoteSummary])
    await advance(0)
    expect(hook.current.results).toBeUndefined()
    expect(searchByMeaning).not.toHaveBeenCalled()
    expect(search).toHaveBeenCalledExactlyOnceWith('slow', undefined)

    await advance(120)
    expect(search).toHaveBeenLastCalledWith('ab', undefined)
    expect(hook.current.results?.search.query).toBe('ab')
    expect(searchByMeaning).toHaveBeenCalledExactlyOnceWith('ab', undefined)
  })

  it('does not publish a result from the old scope for the same query', async () => {
    let answer: (found: NoteSummary[]) => void = () => {}
    const { core, search } = fakeCore(() => new Promise((resolve) => (answer = resolve)))
    const first: SearchScope = { bookId: 'first', filter: null }
    const next: SearchScope = { bookId: 'next', filter: null }
    const hook = renderHook((scope) => searching(core, scope), { props: first })
    act(() => hook.current.setQuery('same'))
    await advance(50)
    expect(search).toHaveBeenCalledExactlyOnceWith('same', first)
    hook.rerender(next)
    answer([{ id: 'wrong-scope' } as NoteSummary])
    await advance(0)
    expect(hook.current.results).toBeUndefined()

    await advance(50)
    expect(search).toHaveBeenLastCalledWith('same', next)
    answer([{ id: 'correct-scope' } as NoteSummary])
    await advance(0)
    expect(hook.current.results?.search.scope).toBe(next)
  })
  it('drops queued semantic work when the field clears, including the previous preview', async () => {
    const { core, searchByMeaning } = fakeCore()
    const slow = pendingRows()
    searchByMeaning
      .mockResolvedValueOnce([{ id: 'private' } as NoteSummary])
      .mockReturnValueOnce(slow.promise)
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('first'))
    await advance(50)
    expect(hook.current.related?.notes[0]?.id).toBe('private')
    act(() => hook.current.setQuery('second'))
    await advance(50)
    act(() => hook.current.setQuery('queued'))
    await advance(50)
    act(() => hook.current.setQuery(''))
    slow.resolve([])
    await advance(0)
    expect(searchByMeaning).toHaveBeenCalledTimes(2)
    expect(hook.current.related).toBeUndefined()
    expect(hook.current.results).toBeUndefined()
  })

  it('drops the previous match and related notes as soon as the scope changes', async () => {
    const { core, searchByMeaning } = fakeCore()
    const scope: SearchScope = { bookId: 'work', filter: null }
    searchByMeaning.mockResolvedValue([{ id: 'related' } as NoteSummary])
    const hook = renderHook((view) => searching(core, view), {
      props: undefined as SearchScope | undefined,
    })
    act(() => hook.current.setQuery('weekly'))
    await advance(50)
    expect(hook.current.results?.found).toHaveLength(1)
    hook.rerender(scope)
    expect(hook.current.results).toBeUndefined()
    expect(hook.current.related).toBeUndefined()
    await advance(50)
    expect(hook.current.results?.search.scope).toBe(scope)
  })

  it('discards a match from before a library reload and never ranks its related notes', async () => {
    const first = pendingRows()
    const second = pendingRows()
    const { core, search, searchByMeaning } = fakeCore()
    search.mockImplementationOnce(async () => ({ found: await first.promise, capped: false }))
    search.mockImplementationOnce(async () => ({ found: await second.promise, capped: false }))
    const hook = renderHook(searching, { props: core })
    act(() => hook.current.setQuery('report'))
    await advance(50)
    act(() => hook.current.rerunSearch())
    first.resolve([{ id: 'before' } as NoteSummary])
    await advance(0)
    expect(search).toHaveBeenCalledTimes(2)
    expect(searchByMeaning).not.toHaveBeenCalled()
    expect(hook.current.results).toBeUndefined()
    second.resolve([{ id: 'after' } as NoteSummary])
    await advance(0)
    expect(hook.current.results?.found[0]?.id).toBe('after')
    expect(searchByMeaning).toHaveBeenCalledExactlyOnceWith('report', undefined)
  })

  it('never invokes callable worker proxies as state initializers or updaters', async () => {
    const first = fakeCore()
    const second = fakeCore()
    const firstProxy = Object.assign(vi.fn(), first.core)
    const secondProxy = Object.assign(vi.fn(), second.core)
    const hook = renderHook(searching, { props: firstProxy as Core })
    act(() => hook.current.setQuery('inbox'))
    await advance(50)
    expect(first.search).toHaveBeenCalledExactlyOnceWith('inbox', undefined)
    hook.rerender(secondProxy)
    await advance(0)
    expect(second.search).toHaveBeenCalledExactlyOnceWith('inbox', undefined)
    expect(firstProxy).not.toHaveBeenCalled()
    expect(secondProxy).not.toHaveBeenCalled()
  })

  it('releases previous results while reconnecting and reruns only the active query', async () => {
    const first = fakeCore()
    const second = fakeCore(async () => [{ id: 'new' } as NoteSummary])
    const hook = renderHook(searching, { props: first.core as Core | undefined })
    act(() => hook.current.setQuery('plan'))
    await advance(50)
    expect(hook.current.results?.found[0]?.id).toBe('plan')
    hook.rerender(undefined)
    expect(hook.current.results).toBeUndefined()
    expect(hook.current.related).toBeUndefined()
    hook.rerender(second.core)
    await advance(0)
    expect(second.search).toHaveBeenCalledExactlyOnceWith('plan', undefined)
    expect(hook.current.results?.found[0]?.id).toBe('new')
  })
})
