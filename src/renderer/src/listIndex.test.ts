import { expect, it } from 'vitest'
import { cardHeights, cardOffsets, measureCards } from './cardHeights'
import { createListIndex, createRowLookup, listEntries } from './listIndex'

const rows = (count: number, prefix = 'n') =>
  Array.from({ length: count }, (_, i) => ({
    id: prefix + i,
    title: 'Title ' + i,
  }))

it('retains only the order across edits, not stale rows, and keeps previous indexes valid', () => {
  const lookup = createListIndex()
  const items = rows(50_000)
  const first = lookup([items])
  expect(first.order).toHaveLength(items.length)
  expect(first.indexOf.get('n49999')).toBe(49_999)
  const renamed = items.slice()
  renamed[49_999] = { id: 'n49999', title: 'New' }
  expect(lookup([renamed])).toBe(first)
  expect(lookup([renamed.slice(0, 2), renamed.slice(2)])).toBe(first)
  const next = lookup([[renamed.at(-1)!], renamed.slice(0, -1)])
  expect(next.indexOf.get('n49999')).toBe(0)
  expect(first.indexOf.get('n49999')).toBe(49_999)
  expect(lookup([renamed.slice(0, -1)]).indexOf.has('n49999')).toBe(false)
  expect(lookup([[]]).order).toEqual([])
})

it('maps every section, note and measured offset through a single row index', () => {
  const lookup = createListIndex()
  for (const pinned of [[], rows(2, 'p')]) {
    for (const notes of [[], rows(4)]) {
      for (const related of [[], rows(3, 'r')]) {
        const index = lookup([pinned, notes, related])
        const listed = pinned.length + notes.length
        const { entryOrder, entryAt, entry } = listEntries(index, pinned.length, listed)
        const expected = [
          ...(pinned.length ? ['section:pinned', ...pinned.map((n) => n.id)] : []),
          ...(pinned.length && notes.length ? ['section:others'] : []),
          ...notes.map((n) => n.id),
          ...(related.length ? ['section:related', ...related.map((n) => n.id)] : []),
        ]
        expect(entryOrder).toEqual(expected)
        expect(entryAt.size).toBe(expected.length)
        expect(entryAt.get('gone')).toBeUndefined()
        const entries = expected.map((id, i) => [id, i])
        expect([...entryAt]).toEqual(entries)
        expect([...entryAt.entries()]).toEqual(entries)
        expect([...entryAt.keys()]).toEqual(expected)
        expect([...entryAt.values()]).toEqual(expected.map((_, i) => i))
        entryAt.forEach((position, key, owner) => {
          expect(owner).toBe(entryAt)
          expect(owner.has(key)).toBe(true)
          expect(expected[position]).toBe(key)
        })
        const measured = measureCards(
          cardHeights(entryOrder, undefined, entryAt),
          new Map(expected.map((id, i) => [id, 10 + i])),
        )
        const offsets = cardOffsets(measured, 0, expected.length, 0)
        for (const [i, id] of expected.entries()) {
          expect(entryAt.get(id)).toBe(i)
          const at = entry(i)
          expect(typeof at === 'number' ? index.order[at] : at.key).toBe(id)
          expect(offsets.at(i + 1)! - offsets.at(i)!).toBe(10 + i)
        }
      }
    }
  }
})

it('looks up fresh data through stable IDs and preserves map order and replacement precedence', () => {
  const get = createRowLookup<{ id: string; title: string }>()
  const items = rows(5)
  const current = get(items, [])
  const replacement = { ...items[1]!, title: 'New' }
  const next = get(items, [replacement])
  expect(current.get('n1')).toBe(items[1])
  expect(next.get('n1')).toBe(replacement)
  expect(next.size).toBe(5)
  expect([...next.keys()]).toEqual(items.map((n) => n.id))
  expect(next.get('n1')).toBe(replacement)
  const promoted = get([items[0]!], items.slice(1))
  expect(promoted.get('n3')).toBe(items[3])
  const recovered = get(items.toReversed(), [])
  expect([...recovered.values()]).toEqual(items.toReversed())
  expect([...current.values()]).toEqual(items)
  expect(get([], []).get('n3')).toBeUndefined()
})
