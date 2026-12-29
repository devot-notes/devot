// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook, settle, unmountAll } from '../../../tests/support/render-hook'
import type { NoteSummary } from '../../core'
import type { Properties } from '../../core/propertyTypes'
import { useTableProperties, readTableBatches, type PropertyLoader } from './useTableProperties'

const note = (id: string, bodyVersion = 1): NoteSummary => ({
  id,
  title: id,
  bodyVersion,
  pinned: false,
  bookId: null,
  createdAt: 1,
  updatedAt: 1,
  tagIds: [],
  status: 'none',
})
const records = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { statusCode: id }]))
afterEach(unmountAll)

it('limits IPC batches and publishes logarithmically many snapshots for a large library', async () => {
  const notes = Array.from({ length: 50_001 }, (_, i) => note(String(i)))
  const load = vi.fn<PropertyLoader>(async (ids) => records(ids))
  const progress: number[] = []
  let count = 0
  await readTableBatches(load, notes, new AbortController().signal, (batch) => {
    count += batch.size
    progress.push(count)
  })
  expect(load).toHaveBeenCalledTimes(101)
  expect(load.mock.calls.every(([ids]) => ids.length <= 500)).toBe(true)
  expect(progress).toEqual([500, 1000, 2000, 4000, 8000, 16000, 32000, 50001])
})

it('drops an in-flight result when its subscription is cancelled', async () => {
  const controller = new AbortController()
  const load = vi.fn<PropertyLoader>(async (ids) => {
    controller.abort()
    return records(ids)
  })
  const publish = vi.fn<() => void>()
  await readTableBatches(load, [note('1')], controller.signal, publish)
  expect(publish).not.toHaveBeenCalled()
})

const show = (load: PropertyLoader, notes: NoteSummary[]) =>
  renderHook(
    (props: { load: PropertyLoader; notes: NoteSummary[] }) =>
      useTableProperties(props.load, props.notes),
    { props: { load, notes } },
  )

it('keeps completed batches when a later read fails and retries only unread notes', async () => {
  const notes = Array.from({ length: 1700 }, (_, i) => note(String(i)))
  const load = vi.fn<PropertyLoader>(async (ids) => {
    if (ids[0] === '1500' && load.mock.calls.length === 4) throw new Error('failed')
    return records(ids)
  })
  const reader = show(load, notes)
  await settle()
  expect(reader.current.failed).toBe(true)
  expect(reader.current.properties.size).toBe(1500)
  expect(reader.current.loaded).toBe(1500)
  act(() => reader.current.retry())
  await settle()
  expect(load).toHaveBeenCalledTimes(5)
  expect(load.mock.calls[4]?.[0]).toHaveLength(200)
  expect(reader.current.failed).toBe(false)
  expect(reader.current.loaded).toBe(1700)
})

it('reuses reads across changes in order, reloads changed bodies and isolates different libraries', async () => {
  const load = vi.fn<PropertyLoader>(async (ids) => records(ids))
  const reader = show(load, [note('a'), note('b')])
  await settle()
  reader.rerender({ load, notes: [note('b'), note('a')] })
  await settle()
  expect(load).toHaveBeenCalledOnce()
  reader.rerender({ load, notes: [note('b', 2), note('a')] })
  expect(reader.current.ready(note('b', 2))).toBe(false)
  await settle()
  expect(load).toHaveBeenLastCalledWith(['b'])
  expect(reader.current.ready(note('b', 2))).toBe(true)
  const other = vi.fn<PropertyLoader>(async () => ({}))
  reader.rerender({ load: other, notes: [note('a')] })
  expect(reader.current.properties.has('a')).toBe(false)
  await settle()
  expect(other).toHaveBeenCalledWith(['a'])
  expect(reader.current.properties.get('a')).toEqual({})
})

it('does not let a late failure undo a newer edit or another property', async () => {
  const load = async () => ({ a: { score: 1, done: false } })
  const row = note('a')
  const reader = show(load, [row])
  await settle()
  let first!: (ok: boolean) => void
  let second!: (ok: boolean) => void
  let third!: (ok: boolean) => void
  act(() => {
    first = reader.current.patch(row, 'score', 2)
    second = reader.current.patch(row, 'score', 3)
    third = reader.current.patch(row, 'done', true)
  })
  expect(reader.current.properties.get('a')).toEqual({ score: 3, done: true })
  act(() => {
    second(true)
    third(true)
    first(false)
  })
  expect(reader.current.properties.get('a')).toEqual({ score: 3, done: true })
  act(() => {
    const before = reader.current.patch(row, 'score', 4)
    const after = reader.current.patch(row, 'score', 5)
    before(false)
    after(false)
  })
  expect(reader.current.properties.get('a')).toEqual({ score: 3, done: true })
})

it('prefers an authoritative newer version after a delayed write response', async () => {
  let source: Properties = { score: 1 }
  const load: PropertyLoader = async () => ({ a: source })
  const row = note('a')
  const reader = show(load, [row])
  await settle()
  let finish!: (ok: boolean) => void
  act(() => {
    finish = reader.current.patch(row, 'score', 2)
  })
  source = { score: 9 }
  reader.rerender({ load, notes: [note('a', 2)] })
  await settle()
  expect(reader.current.properties.get('a')).toEqual({ score: 9 })
  act(() => finish(true))
  expect(reader.current.properties.get('a')).toEqual({ score: 9 })
})

it('coalesces edits and reorders during a large read, reusing staged heads only at the same version', async () => {
  const notes = Array.from({ length: 2_500 }, (_, i) => note(String(i)))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let batches = 0
  const load = vi.fn<PropertyLoader>(async (ids) => {
    const batch = ++batches
    if (batch === 4) await gate
    return Object.fromEntries(ids.map((id) => [id, { batch }]))
  })
  const reader = show(load, notes)
  await settle()
  expect(load).toHaveBeenCalledTimes(4)
  expect(reader.current.loaded).toBe(1000)
  for (let i = 0; i < 20; i++) {
    reader.rerender({ load, notes: [note('transient' + i), ...notes] })
  }
  const latest = notes
    .slice()
    .reverse()
    .map((row) => (row.id === '1700' ? note('1700', 2) : row))
  reader.rerender({ load, notes: latest })
  await settle()
  expect(load).toHaveBeenCalledTimes(4)
  release()
  await settle()
  expect(reader.current.loaded).toBe(2500)
  expect(reader.current.properties.get('1200')).toEqual({ batch: 3 })
  expect(reader.current.properties.get('1800')).toEqual({ batch: 4 })
  expect(reader.current.properties.get('1700')?.batch).toBeGreaterThan(4)
  expect(load.mock.calls.flatMap(([ids]) => ids)).toHaveLength(2501)
})

it('discards errors and data for superseded views and does not hold up another library', async () => {
  let reject!: (error: Error) => void
  const gate = new Promise<Record<string, Properties>>((_, stop) => {
    reject = stop
  })
  const load = vi.fn<PropertyLoader>(() => gate)
  const reader = show(load, [note('a')])
  reader.rerender({ load, notes: [note('b')] })
  const other = vi.fn<PropertyLoader>(async () => ({ a: { score: 7 } }))
  reader.rerender({ load: other, notes: [note('a')] })
  await settle()
  expect(reader.current.properties.get('a')).toEqual({ score: 7 })
  reject(new Error('failed'))
  await settle()
  expect(load).toHaveBeenCalledOnce()
  expect(reader.current.properties.get('a')).toEqual({ score: 7 })
  expect(reader.current.failed).toBe(false)
})
