import { expect, it } from 'vitest'
import { MAX_SEARCH_TERMS, resolveSearchBranches, searchPlan } from '../../../core/search'
import { savedQueryText, summaryMatcher } from '../../../core/savedSearches'
import type { TagRecord } from '../../../core/storage'
import { splitSearchPills } from '../searchPills'
import { readTagSearch, writeTagSearch } from './tagSearch'

const tag = (suffix: string, name: string) =>
  ({
    id: '0192a6f0-0000-7000-8000-00000000f00' + suffix,
    name,
    deletedAt: null,
  }) as TagRecord
const alpha = tag('1', 'Alpha')
const beta = tag('2', 'Beta plan')
const quote = tag('3', 'Say "hello"')
const mixed = tag('4', 'Clients\' "urgent"')
const tags = [alpha, beta, quote, mixed]

it('builds removable AND pills and a savable query for names with spaces or quotes', () => {
  const ids = tags.map((t) => t.id)
  const text = writeTagSearch({ base: '', ids }, tags)!
  expect(text).toContain('tag:Alpha tag:"Beta plan"')
  expect(text).toContain('tagId:' + mixed.id)
  expect(splitSearchPills(text, { tags }).pills.map((p) => p.label ?? p.value)).toEqual(
    tags.map((t) => t.name),
  )
  const saved = savedQueryText(text, tags)
  expect(readTagSearch(saved, tags)).toEqual({ ids, base: '' })
  const plan = searchPlan(saved)
  const resolved = resolveSearchBranches(plan.branches, { tags, books: [] })
  expect(resolved[0]?.sets).toEqual(ids.map((id) => ({ kind: 'tag', ids: [id], negate: false })))
  const matches = summaryMatcher(resolved)!
  expect(matches({ tagIds: ids } as Parameters<typeof matches>[0])).toBe(true)
  expect(matches({ tagIds: ids.slice(1) } as Parameters<typeof matches>[0])).toBe(false)
})

it('uses IDs for ambiguous or deleted tags without broadening a selection', () => {
  const duplicate = tag('5', 'ALPHA')
  const both = [...tags, duplicate]
  const state = { base: '', ids: [alpha.id, duplicate.id] }
  const text = writeTagSearch(state, both)!
  expect(text).toBe('tagId:' + alpha.id + ' tagId:' + duplicate.id + ' ')
  expect(readTagSearch(text, both)).toEqual(state)
  expect(readTagSearch('tag:alpha', both)).toEqual({ base: 'tag:alpha', ids: [] })
  expect(writeTagSearch(state, [duplicate])).toBe('tagId:' + alpha.id + ' tag:ALPHA ')
})

it('keeps negative filters and the original search scope, including grouped alternatives', () => {
  expect(readTagSearch('tag:alpha -tag:"Beta plan" #Alpha review', tags)).toEqual({
    ids: [alpha.id],
    base: '-tag:"Beta plan" review',
  })
  const base = 'line:(a b) OR tag:"Beta plan"'
  const text = writeTagSearch({ base, ids: [alpha.id] }, tags)!
  expect(text).toBe('tag:Alpha (' + base + ')')
  expect(searchPlan(text).branches.map((branch) => branch.map((c) => c.value))).toEqual([
    ['Alpha', 'a', 'b'],
    ['Alpha', beta.name],
  ])
  expect(readTagSearch(base, tags)).toEqual({ base, ids: [] })
  expect(readTagSearch(text, tags).ids).toEqual([alpha.id])
  expect(writeTagSearch({ base, ids: [] }, tags)).toBe(base)
})

it('does not truncate existing input or silently drop the last term', () => {
  const ids = [alpha.id]
  const full = 'word '.repeat(MAX_SEARCH_TERMS)
  expect(writeTagSearch({ base: full, ids }, tags)).toBeUndefined()
  expect(writeTagSearch({ base: 'x'.repeat(1000), ids }, tags)).toBeUndefined()
  expect(writeTagSearch({ base: 'name', ids: [alpha.id, alpha.id] }, tags)).toBe('tag:Alpha name')
})

it('reuses resolved names between the sidebar and pills without caching across tag snapshots', () => {
  let reads = 0
  const library = Array.from({ length: 10_000 }, (_, i) => ({
    ...tag(String(i), 'Project' + i),
    get name() {
      reads++
      return 'Project' + i
    },
  }))
  const prefix = 'tag:project9998 #project9999 '
  const ids = library.slice(-2).map((t) => t.id)
  expect(readTagSearch(prefix, library).ids).toEqual(ids)
  reads = 0
  expect(splitSearchPills(prefix + 'd', { tags: library }).pills).toHaveLength(2)
  expect(readTagSearch(prefix + 'da', library).ids).toEqual(ids)
  expect(reads).toBeLessThan(30)

  const renamed = [...library.slice(0, -2), tag('7', 'Project9999'), library.at(-1)!]
  expect(readTagSearch(prefix, renamed).ids).toEqual([])
  expect(splitSearchPills(prefix, { tags: renamed }).pills).toHaveLength(2)
  expect(readTagSearch(prefix, library).ids).toEqual(ids)
})

it('checks for namesakes lazily after a pill resolves the first match', () => {
  let reads = 0
  const later = {
    ...tag('6', 'ALPHA'),
    get name() {
      reads++
      return 'ALPHA'
    },
  }
  const snapshot = [alpha, later]
  expect(splitSearchPills('tag:Alpha ', { tags: snapshot }).pills).toHaveLength(1)
  expect(reads).toBe(0)
  expect(readTagSearch('tag:alpha', snapshot).ids).toEqual([])
  expect(reads).toBe(1)
})

it('falls back to a shorter ID when a renamed tag would exceed the saved search limit', () => {
  const state = { base: 'x'.repeat(940), ids: [alpha.id, beta.id] }
  const renamed = { ...alpha, name: 'a'.repeat(95) }
  const records = [renamed, beta]
  const text = writeTagSearch(state, records)
  expect(text).toBe('tagId:' + alpha.id + ' tag:"Beta plan" ' + state.base)
  expect(readTagSearch(text!, records)).toEqual(state)
})
