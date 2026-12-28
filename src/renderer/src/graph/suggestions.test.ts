import { it, expect } from 'vitest'
import { suggestions } from './suggestions'

it('ranks unlinked notes by mutual neighbours, shared tags and title words inside this view', () => {
  const notes = Array.from({ length: 10 }, (_, id) => ({
    id: String(id),
    kind: 'note',
    title: 'Atlas field',
    tagIds: ['a'],
  }))
  notes[4]!.kind = 'tag'
  notes[5]!.title = 'Other'
  notes[5]!.tagIds = []
  const edges = [
    { source: 1, target: 0, kind: 'link' },
    { source: 2, target: 1, kind: 'link' },
    { source: 3, target: 0, kind: 'semantic' },
  ]
  const hits = suggestions({ notes, edges }, '0')
  expect(hits.map((h) => h.id)).toEqual(['2', '6', '7', '8', '9'])
  expect(hits[0]).toMatchObject({ mutual: 1, tags: 1 })
  expect(suggestions({ notes, edges }, 'missing')).toEqual([])
})
it('finds isolated titles across scripts and ignores pure dates', () => {
  const notes = ['\u6771\u4eac\u65c5\u884c', '\u6771\u4eac', '2026-12-28', '2026-12-29'].map(
    (title, i) => ({ id: String(i), kind: 'note', title, tagIds: [] }),
  )
  expect(suggestions({ notes, edges: [] }, '0').map((n) => n.id)).toEqual(['1'])
  expect(suggestions({ notes, edges: [] }, '2')).toEqual([])
})
