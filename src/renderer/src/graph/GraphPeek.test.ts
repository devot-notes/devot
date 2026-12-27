import { it, expect, vi } from 'vitest'
import { peekLoader } from './GraphPeek'

it('skips passing nodes and discards late previews after a move or dismissal', async () => {
  vi.useFakeTimers()
  try {
    const load = vi.fn<Parameters<typeof peekLoader>[0]>(async (id: string) => ({
      title: id,
      excerpt: id,
    }))
    const show = vi.fn<Parameters<typeof peekLoader>[1]>()
    const peek = peekLoader(load, show)
    peek('a')
    peek('b')
    vi.runAllTimers()
    peek('c')
    await vi.runAllTimersAsync()
    expect(load.mock.calls.map(([id]) => id)).toEqual(['b', 'c'])
    expect(show.mock.calls.flatMap(([p]) => (p ? [p.title] : []))).toEqual(['c'])
    peek()
    expect(show).toHaveBeenLastCalledWith(undefined)
  } finally {
    vi.useRealTimers()
  }
})
