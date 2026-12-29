import { describe, expect, it } from 'vitest'
import type { BookRecord, NoteSummary } from '../../core'
import { TEMPLATES_BOOK_ID } from '../../core/books'
import {
  changedNotes,
  homeOf,
  keepUnchanged,
  retitled,
  sameCounts,
  sameSearchRows,
  viewLists,
  withSummaries,
  withWrites,
} from './listUpdates'

const note = (id: string, extra: Partial<NoteSummary> = {}): NoteSummary => ({
  id,
  title: id,
  createdAt: 1,
  updatedAt: 10,
  bodyVersion: 1,
  bookId: null,
  status: 'none',
  pinned: false,
  tagIds: [],
  ...extra,
})

const book = (id: string, parentId: string | null = null): BookRecord =>
  ({ id, name: id, parentId }) as unknown as BookRecord

describe('withWrites', () => {
  it('dates the notes written since with their new time', () => {
    const list = [note('a'), note('b'), note('c')]
    const next = withWrites(list, new Map([['b', 20]]))
    expect(next.map((n) => n.updatedAt)).toEqual([10, 20, 10])
    // The rest keep their objects, so their rows do not render again.
    expect(next[0]).toBe(list[0])
    expect(next[2]).toBe(list[2])
  })

  it('returns the same list when no write concerns it', () => {
    const list = [note('a'), note('b')]
    expect(withWrites(list, new Map([['z', 20]]))).toBe(list)
    // A write that is not newer (an older save landing late) changes nothing.
    expect(withWrites(list, new Map([['a', 5]]))).toBe(list)
  })
})

describe('keepUnchanged', () => {
  it('takes the first list without copying it and preserves the empty list when both are empty', () => {
    const loaded = [note('a'), note('b')]
    const empty: NoteSummary[] = []
    expect(keepUnchanged(empty, loaded)).toBe(loaded)
    expect(keepUnchanged(empty, [])).toBe(empty)
    expect(keepUnchanged(loaded, empty)).toBe(empty)
    expect(keepUnchanged(loaded, [note('a'), note('c'), note('b')])[2]).toBe(loaded[1])
  })

  it('keeps the earlier object of every note that did not change', () => {
    const prev = [note('a', { tagIds: ['t'] }), note('b')]
    const next = [note('a', { tagIds: ['t'] }), note('b', { title: 'B' })]
    const kept = keepUnchanged(prev, next)
    expect(kept[0]).toBe(prev[0])
    expect(kept[1]).toBe(next[1])
  })

  it('returns the earlier list when nothing changed, and the new one when the order did', () => {
    const prev = [note('a'), note('b', { excerpt: 'x' })]
    expect(keepUnchanged(prev, [note('a'), note('b', { excerpt: 'x' })])).toBe(prev)
    const swapped = keepUnchanged(prev, [note('b', { excerpt: 'x' }), note('a')])
    expect(swapped).not.toBe(prev)
    expect(swapped[0]).toBe(prev[1])
    expect(swapped[1]).toBe(prev[0])
  })

  it('distinguishes duplicate task lines when the search changes', () => {
    const hit = (at: number, checked: boolean) =>
      note('a', { excerpt: 'Ship', task: { at, checked } })
    const prev = [hit(3, false)]
    expect(keepUnchanged(prev, [hit(3, false)])).toBe(prev)
    expect(keepUnchanged(prev, [hit(15, false)])).not.toBe(prev)
    expect(keepUnchanged(prev, [hit(3, true)])).not.toBe(prev)
    expect(keepUnchanged(prev, [note('a', { excerpt: 'Ship' })])).not.toBe(prev)
  })

  it('treats any field as a change', () => {
    const prev = [note('a')]
    for (const change of [
      { title: 'x' },
      { updatedAt: 11 },
      { createdAt: 2 },
      { bookId: 'b' },
      { status: 'active' as const },
      { pinned: true },
      { tagIds: ['t'] },
      { excerpt: 'e' },
      { link: { at: 0, targetId: 'b' } },
      { property: { key: 'priority', at: 4 } },
      { bodyVersion: 2 },
    ]) {
      expect(keepUnchanged(prev, [note('a', change)])[0]).not.toBe(prev[0])
    }
  })
})

describe('withSummaries', () => {
  it('puts in the rows read again, in place, and keeps the rest', () => {
    const list = [note('a'), note('b'), note('c')]
    const next = withSummaries(list, [note('b', { title: 'B', updatedAt: 20 })])
    expect(next.map((n) => [n.id, n.title, n.updatedAt])).toEqual([
      ['a', 'a', 10],
      ['b', 'B', 20],
      ['c', 'c', 10],
    ])
    expect(next[0]).toBe(list[0])
    expect(next[2]).toBe(list[2])
  })

  it('returns the same list when no row read again changed', () => {
    const list = [note('a'), note('b')]
    expect(withSummaries(list, [note('a')])).toBe(list)
    expect(withSummaries(list, [note('z')])).toBe(list)
  })

  it('takes a new body version as a change', () => {
    const list = [note('a')]
    expect(withSummaries(list, [note('a', { bodyVersion: 2 })])[0]?.bodyVersion).toBe(2)
  })
})

describe('changedNotes', () => {
  it('names the notes listed in only one of the lists, or listed differently', () => {
    const prev = [note('a'), note('b'), note('c'), note('d')]
    const next = [note('d'), note('a'), note('b', { status: 'active' }), note('e')]
    expect(changedNotes(prev, next).sort()).toEqual(['b', 'c', 'e'])
  })

  it('counts a new body version as a change, and nothing when the lists match', () => {
    expect(changedNotes([note('a')], [note('a', { bodyVersion: 2 })])).toEqual(['a'])
    expect(changedNotes([note('a')], [note('a')])).toEqual([])
  })
})

describe('retitled', () => {
  it('renames the note listed and keeps the rest', () => {
    const list = [note('a'), note('b')]
    const next = retitled(list, 'b', 'New')
    expect(next.map((n) => n.title)).toEqual(['a', 'New'])
    expect(next[0]).toBe(list[0])
  })

  it('returns the same list when the note is not listed or already has the title', () => {
    const list = [note('a')]
    expect(retitled(list, 'z', 'New')).toBe(list)
    expect(retitled(list, 'a', 'a')).toBe(list)
  })
})

describe('viewLists', () => {
  const books = [book('work'), book('sub', 'work'), book('home')]

  it('lists a note in the library by its notebook and the filter', () => {
    const plain = note('a', { bookId: 'sub' })
    const all = { kind: 'library', bookId: null, filter: null } as const
    expect(viewLists(all, plain, books)).toBe(true)
    expect(viewLists({ ...all, bookId: 'work' }, plain, books)).toBe(true)
    expect(viewLists({ ...all, bookId: 'home' }, plain, books)).toBe(false)
    expect(viewLists({ ...all, filter: { kind: 'pinned' } }, plain, books)).toBe(false)
    expect(
      viewLists({ ...all, filter: { kind: 'pinned' } }, { ...plain, pinned: true }, books),
    ).toBe(true)
    expect(viewLists({ ...all, filter: { kind: 'status', status: 'active' } }, plain, books)).toBe(
      false,
    )
    expect(viewLists({ ...all, filter: { kind: 'tag', tagId: 't' } }, plain, books)).toBe(false)
    expect(
      viewLists(
        { ...all, filter: { kind: 'tag', tagId: 't' } },
        { ...plain, tagIds: ['t'] },
        books,
      ),
    ).toBe(true)
  })

  it('lists templates only in Templates, and nothing in the Trash', () => {
    const template = note('t', { bookId: TEMPLATES_BOOK_ID })
    const all = { kind: 'library', bookId: null, filter: null } as const
    expect(viewLists({ kind: 'templates' }, template, books)).toBe(true)
    expect(viewLists({ kind: 'templates' }, note('a'), books)).toBe(false)
    expect(viewLists(all, template, books)).toBe(false)
    expect(viewLists({ kind: 'trash' }, note('a'), books)).toBe(false)
  })
})

describe('homeOf', () => {
  it("is the note's notebook, All Notes without one, and Templates for a template", () => {
    expect(homeOf(note('a', { bookId: 'work' }))).toEqual({ kind: 'book', id: 'work' })
    expect(homeOf(note('a'))).toEqual({ kind: 'all' })
    expect(homeOf(note('t', { bookId: TEMPLATES_BOOK_ID }))).toEqual({ kind: 'templates' })
  })
})

describe('sameCounts', () => {
  it('compares counts by content', () => {
    expect(sameCounts(new Map([['a', 1]]), new Map([['a', 1]]))).toBe(true)
    expect(sameCounts(new Map([['a', 1]]), new Map([['a', 2]]))).toBe(false)
    expect(sameCounts(new Map([['a', 1]]), new Map([['b', 1]]))).toBe(false)
    expect(
      sameCounts(
        new Map([['a', 1]]),
        new Map([
          ['a', 1],
          ['b', 1],
        ]),
      ),
    ).toBe(false)
  })
})

describe('sameSearchRows', () => {
  const row = { id: 's', name: 'Doing', count: 2 as number | null }

  it('keeps rows that show the same, and not ones whose order, name or count changed', () => {
    expect(sameSearchRows([row], [{ ...row }])).toBe(true)
    expect(sameSearchRows([row], [{ ...row, count: 3 }])).toBe(false)
    expect(sameSearchRows([row], [{ ...row, count: null }])).toBe(false)
    expect(sameSearchRows([row], [{ ...row, name: 'Done' }])).toBe(false)
    const other = { ...row, id: 't' }
    expect(sameSearchRows([row, other], [other, row])).toBe(false)
    expect(sameSearchRows([row], [row, other])).toBe(false)
  })
})

it('skips re-indexing intact row objects on either side of an insertion or local edit', () => {
  let reads = 0
  const prev = Array.from({ length: 20_000 }, (_, i) => ({
    ...note(String(i)),
    get id() {
      reads++
      return String(i)
    },
  }))
  const inserted = prev.toSpliced(5, 0, note('new'))
  expect(changedNotes(prev, inserted)).toEqual(['new'])
  expect(keepUnchanged(prev, inserted).at(-1)).toBe(prev.at(-1))
  const changed = prev.toSpliced(15555, 1, note('15555', { title: 'Renamed' }))
  expect(changedNotes(prev, changed)).toEqual(['15555'])
  expect(keepUnchanged(prev, changed)[15555]?.title).toBe('Renamed')
  expect(reads).toBeLessThan(30)
})

it('reconciles reordered, removed, inserted and edited middle rows while retaining both ends', () => {
  const prev = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => note(id))
  const next = [note('a'), note('d'), note('g'), note('b', { updatedAt: 99 }), note('e'), note('f')]
  expect(changedNotes(prev, next)).toEqual(['g', 'b', 'c'])
  const result = keepUnchanged(prev, next)
  expect(result).toEqual(next)
  expect(result[0]).toBe(prev[0])
  expect(result[1]).toBe(prev[3])
  expect(result[3]).toBe(next[3])
  expect(result[5]).toBe(prev[5])
})

it('reconciles one newly promoted summary without indexing the whole moved range', () => {
  let reads = 0
  function row(i: number, title = 'Title'): NoteSummary {
    return {
      ...note(String(i), { title }),
      get id() {
        reads++
        return String(i)
      },
    }
  }
  const before = Array.from({ length: 2000 }, (_, i) => row(i))
  const incoming = Array.from({ length: 2000 }, (_, i) => row(i))
  const promoted = row(1996, 'Updated')
  incoming.splice(1996, 1)
  incoming.splice(1, 0, promoted)
  const previous = row(1996)
  const next = keepUnchanged(before, incoming)
  expect(reads).toBeLessThan(3 * before.length)
  expect(next[0]).toBe(before[0])
  expect(next[1]).toBe(promoted)
  expect(next[2]).toBe(before[1])
  expect(next[1996]).toBe(before[1995])
  expect(next[1997]).toBe(before[1997])
  reads = 0
  expect(changedNotes(before, next)).toEqual(['1996'])
  expect(reads).toBeLessThan(20)
  incoming[1] = previous
  expect(keepUnchanged(before, incoming)[1]).toBe(before[1996])
  expect(changedNotes(before, incoming)).toEqual([])
  incoming[50] = row(49, 'Also edited')
  expect(changedNotes(before, incoming)).toEqual(['49'])
  expect(keepUnchanged(before, incoming)[50]).toBe(incoming[50])
})
