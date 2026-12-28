import { expect, it } from 'vitest'
import { memoryStorage } from '../../../../tests/support/local-storage'
import {
  tabStore,
  reconcileTabs,
  keepTabs,
  moveTab,
  visibleTabs,
  emptyTabs,
  MAX_TABS,
} from './noteTabs'

const a = '0192a6f0-0000-7000-8000-00000000000a'
const b = '0192a6f0-0000-7000-8000-00000000000b'
const c = '0192a6f0-0000-7000-8000-00000000000c'
const saved = { ids: [a, b], active: a, beside: b }

it('reuses a transient tab while browsing, swapping rather than showing one note twice', () => {
  const next = reconcileTabs(saved, c, () => true)
  expect(visibleTabs(next)).toEqual([a, b, c])
  expect(visibleTabs(reconcileTabs(next, a, () => true))).toEqual([a, b])
  expect(reconcileTabs(saved, b, () => true)).toEqual({ ids: [a, b], active: b, beside: a })
})
it('filters moved or removed notes, including the reference', () => {
  expect(reconcileTabs(saved, c, (id) => id !== b)).toEqual({
    ids: [a],
    active: c,
    beside: undefined,
  })
  expect(reconcileTabs(saved, c, () => false)).toEqual(emptyTabs())
})
it('persists order and split by workspace and window, tolerating bad data', () => {
  const storage = memoryStorage()
  const store = tabStore('main', c, storage)
  store.save(moveTab(saved, a, b))
  expect(store.load()).toEqual({ ...saved, ids: [b, a] })
  expect(tabStore('main', undefined, storage).load()).toEqual(emptyTabs())
  expect(tabStore('secondary', c, storage).load()).toEqual(emptyTabs())
  storage.setItem(store.key, JSON.stringify({ ids: [a, null, a, 'oops'], active: 12, beside: b }))
  expect(store.load()).toEqual({ ids: [a], active: undefined, beside: undefined })
  storage.setItem(store.key, '?')
  expect(store.load()).toEqual(emptyTabs())
})
it('bounds the working set and keeps the reference and current note', () => {
  let tabs = saved
  for (let i = 0; i < MAX_TABS * 2; i++) tabs = { ...tabs, ids: keepTabs(tabs, String(i)) }
  expect(tabs.ids).toHaveLength(MAX_TABS)
  expect(tabs.ids).toContain(a)
  expect(tabs.ids).toContain(b)
  expect(tabs.ids.at(-1)).toBe(String(MAX_TABS * 2 - 1))
})
