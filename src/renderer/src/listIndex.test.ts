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

it('leaves the full live index cold for one open note and bounds work as more IDs are read', () => {
  let reads = 0
  const items = Array.from({ length: 50_000 }, (_, i) => {
    const id = 'n' + i
    return {
      get id() {
        reads++
        return id
      },
      title: 'Note ' + i,
    }
  })
  const build = createRowLookup<(typeof items)[number]>()
  const current = build(items, [])
  expect(reads).toBe(0)
  for (let i = 0; i < 100; i++) {
    expect(current.get('n49999')).toBe(items.at(-1))
    expect(current.has('n49999')).toBe(true)
  }
  expect(reads).toBeLessThan(10)
  for (let i = 0; i < 100; i++) expect(current.has('missing')).toBe(false)
  for (let i = 0; i < 100; i++) expect(current.get('n' + i)).toBe(items[i])
  expect(reads).toBeLessThan(8 * items.length)
  const replacement = { id: 'n3', title: 'New' }
  const updated = items.slice()
  updated[3] = replacement
  const after = build(updated, [])
  expect(after.get('n3')).toBe(replacement)
  expect(current.get('n3')).toBe(items[3])
  expect(after.size).toBe(items.length)
  expect(after.has('n50000')).toBe(false)
})

it('preserves later duplicate precedence even before the first index is built', () => {
  const items = rows(12)
  const newer = { id: 'n1', title: 'Latest' }
  const template = { id: 'n1', title: 'Template' }
  const build = createRowLookup<(typeof items)[number]>()
  const live = build([...items, newer], [])
  expect(live.get('n1')).toBe(newer)
  expect(live.has('missing')).toBe(false)
  const combined = build([...items, newer], [template])
  expect(combined.get('n1')).toBe(template)
  expect(live.get('n1')).toBe(newer)
  expect(combined.size).toBe(items.length)
  expect([...combined.values()][1]).toBe(template)
  expect(combined.get('n1')).toBe(template)
})
