// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { NoteSummary } from '../../../core'
import { useNoteGroups } from './useListedNotes'
import { retitled, withSummaries, withWrites } from '../listUpdates'
import type { ListOrder } from '../noteSort'
import { collected } from '../../../../tests/support/collected'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'

afterEach(unmountAll)

const summaries = (n: number): NoteSummary[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `0192a6f0-0000-7000-8000-${String(i).padStart(12, '0')}`,
    title: `Note ${i}`,
    createdAt: i,
    updatedAt: i,
    bodyVersion: 0,
    bookId: null,
    status: 'none',
    pinned: i % 11 === 0,
    tagIds: [],
  }))

const ORDER: ListOrder = { key: 'updated', direction: 'desc' }
const grouped = (notes: NoteSummary[]) => useNoteGroups(notes, [], null, null, ORDER, ['en'])

describe('the note lists of earlier saves', () => {
  it('are let go once the window lists newer ones', async () => {
    let notes = summaries(500)
    const hook = renderHook(grouped, { props: notes })
    const earlier: WeakRef<object>[] = []
    const id = notes[3]!.id
    for (let save = 1; save <= 30; save += 1) {
      notes = withWrites(notes, new Map([[id, 1_000 + save]]))
      notes = withSummaries(notes, [{ ...notes.find((n) => n.id === id)!, bodyVersion: save }])
      notes = retitled(notes, id, `Saved ${save}`)
      hook.rerender(notes)
      // React keeps the render before the last as well.
      if (save < 29) earlier.push(new WeakRef(notes), new WeakRef(hook.current))
    }
    expect(hook.current.others[0]?.title).toBe('Saved 30')
    expect(await collected(earlier)).toBe(true)
  })
})

it('moves notes across pinned, tagged and status groups without re-sorting a large library', () => {
  let reads = 0
  const notes = summaries(50_000).map((n, i): NoteSummary => ({
    ...n,
    status: i === 1 ? 'none' : 'active',
    get title() {
      reads++
      return n.title
    },
  }))
  const books: never[] = []
  const locale = ['en']
  const by = { kind: 'status', status: 'active' } as const
  const order = { key: 'title', direction: 'asc' } as const
  const hook = renderHook(
    (list: NoteSummary[]) => useNoteGroups(list, books, null, by, order, locale),
    { props: notes },
  )
  const next = [...notes]
  next[0] = { ...notes[0]!, status: 'none' }
  next[1] = { ...notes[1]!, status: 'active', pinned: true }
  next[2] = { ...notes[2]!, tagIds: ['tag'], pinned: true }
  next[11] = { ...notes[11]!, pinned: false }
  reads = 0
  hook.rerender(next)
  expect(reads).toBeLessThan(300)
  expect(hook.current.pinned.slice(0, 2)).toEqual([next[1], next[2]])
  expect(hook.current.others).toContain(next[11])
  expect(hook.current.others).not.toContain(next[2])
  expect(hook.current.pinned).not.toContain(next[0])
})

it('reuses a previously ordered filter when revisited and drops its result when notes change', () => {
  const books: never[] = []
  const locale = ['en']
  const notes = summaries(300)
  const hook = renderHook(
    ({ list, tagId }: { list: NoteSummary[]; tagId: string }) =>
      useNoteGroups(list, books, null, { kind: 'tag', tagId }, ORDER, locale),
    { props: { list: notes, tagId: 'one' } },
  )
  const empty = hook.current
  hook.rerender({ list: notes, tagId: 'other' })
  expect(hook.current).not.toBe(empty)
  hook.rerender({ list: notes, tagId: 'one' })
  expect(hook.current).toBe(empty)
  const added = { ...notes[0]!, tagIds: ['one'] }
  hook.rerender({ list: [added, ...notes.slice(1)], tagId: 'one' })
  expect(hook.current.pinned).toEqual([added])
})
