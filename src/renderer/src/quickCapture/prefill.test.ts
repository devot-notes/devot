// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readPrefills, usePrefills, withPrefill, type Prefill } from './prefill'
import { renderHook, settle, unmountAll } from '../../../../tests/support/render-hook'
import { mockTauri } from '../../../../tests/support/tauri-events'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', false))

const EVENT = 'devot://quick-capture-prefill'
const TAKE = 'quick_capture_prefill_take'

describe('withPrefill', () => {
  it('fills an empty window with the link text', () => {
    expect(withPrefill({ title: '', body: '' }, { title: 'Page', body: 'quote' })).toEqual({
      title: 'Page',
      body: 'quote',
    })
  })

  it('keeps what is typed and adds the link text after it', () => {
    expect(
      withPrefill({ title: 'Mine', body: 'typed\n\n' }, { title: 'Page', body: 'quote' }),
    ).toEqual({ title: 'Mine', body: 'typed\n\nPage\nquote' })
    expect(withPrefill({ title: 'Mine', body: '' }, { title: 'Mine', body: 'quote' })).toEqual({
      title: 'Mine',
      body: 'quote',
    })
    expect(withPrefill({ title: ' ', body: 'typed' }, { title: 'Page', body: '' })).toEqual({
      title: 'Page',
      body: 'typed',
    })
  })
})

describe('readPrefills', () => {
  it('takes only well-formed captures', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(readPrefills(null)).toEqual([])
    expect(
      readPrefills([{ title: 'a', body: 'b', extra: 1 }, { title: 1, body: '' }, 'x']),
    ).toEqual([{ title: 'a', body: 'b' }])
    expect(console.warn).toHaveBeenCalledWith('W_CAPTURE_LINK_INVALID')
  })
})

let tauri: ReturnType<typeof mockTauri> | undefined
afterEach(() => {
  unmountAll()
  tauri?.clear()
  tauri = undefined
  vi.restoreAllMocks()
})

function waiting(...batches: Prefill[][]) {
  return (cmd: string) => (cmd === TAKE ? (batches.shift() ?? []) : null)
}

describe('usePrefills', () => {
  it('asks for what waits only once it listens, then takes each link as it comes', async () => {
    const one = { title: 'one', body: '' }
    const two = { title: 'two', body: '' }
    const ipc = mockTauri(waiting([one], [two]))
    tauri = ipc
    ipc.hold()
    const apply = vi.fn<(prefills: Prefill[]) => void>()
    renderHook(() => usePrefills(apply, false), { props: undefined })
    await vi.waitFor(() => expect(ipc.asked(EVENT)).toBe(1))
    await settle()
    expect(ipc.invoked).not.toContain(TAKE)
    ipc.release()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith([one]))
    ipc.emit(EVENT)
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith([two]))
  })

  it('takes nothing while a save is on its way, and takes what came once it ends', async () => {
    const later = { title: 'later', body: '' }
    const ipc = mockTauri(waiting([], [later]))
    tauri = ipc
    const apply = vi.fn<(prefills: Prefill[]) => void>()
    const hook = renderHook(({ paused }: { paused: boolean }) => usePrefills(apply, paused), {
      props: { paused: false },
    })
    await vi.waitFor(() => expect(ipc.invoked.filter((c) => c === TAKE)).toHaveLength(1))
    hook.rerender({ paused: true })
    await settle()
    ipc.emit(EVENT)
    await settle()
    expect(ipc.invoked.filter((c) => c === TAKE)).toHaveLength(1)
    hook.rerender({ paused: false })
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith([later]))
  })

  it('unmounted, applies nothing that arrives after', async () => {
    const ipc = mockTauri(waiting([{ title: 'late', body: '' }]))
    tauri = ipc
    ipc.hold()
    const apply = vi.fn<(prefills: Prefill[]) => void>()
    const hook = renderHook(() => usePrefills(apply, false), { props: undefined })
    await vi.waitFor(() => expect(ipc.asked(EVENT)).toBe(1))
    hook.unmount()
    ipc.release()
    await settle()
    expect(ipc.invoked).not.toContain(TAKE)
    expect(apply).not.toHaveBeenCalled()
  })
})

function delayed() {
  let answer!: (batch: Prefill[]) => void
  const response = new Promise<Prefill[]>((resolve) => {
    answer = resolve
  })
  return { response, answer }
}

async function pendingReads(...replies: (Prefill[] | Promise<Prefill[]>)[]) {
  const ipc = mockTauri((cmd) => (cmd === TAKE ? (replies.shift() ?? []) : null))
  tauri = ipc
  const count = () => ipc.invoked.filter((c) => c === TAKE).length
  const apply = vi.fn<(prefills: Prefill[]) => void>()
  const hook = renderHook(({ paused }: { paused: boolean }) => usePrefills(apply, paused), {
    props: { paused: false },
  })
  await vi.waitFor(() => expect(count()).toBe(1))
  return { hook, count, apply, arrive: () => ipc.emit(EVENT) }
}

it('holds an in-flight reply until a failed save returns to the old draft', async () => {
  const first = delayed()
  const item = { title: 'Clip', body: 'late' }
  const { apply, hook } = await pendingReads(first.response)
  hook.rerender({ paused: true })
  first.answer([item])
  await settle()
  expect(apply).not.toHaveBeenCalled()
  hook.rerender({ paused: false })
  await settle()
  expect(apply).toHaveBeenCalledExactlyOnceWith([item])
})

it('takes pending and newly queued clips as one next draft after saving', async () => {
  const first = delayed()
  const second = delayed()
  const a = { title: 'First', body: 'sent before saving' }
  const b = { title: 'Second', body: 'sent during saving' }
  const c = { title: 'Third', body: 'sent while draining' }
  const { apply, hook, count, arrive } = await pendingReads(first.response, second.response, [c])
  hook.rerender({ paused: true })
  arrive()
  const next = hook.current()
  await settle()
  expect(count()).toBe(1)
  first.answer([a])
  await vi.waitFor(() => expect(count()).toBe(2))
  arrive()
  second.answer([b])
  expect(await next).toEqual([a, b, c])
  hook.rerender({ paused: false })
  await settle()
  expect(apply).not.toHaveBeenCalled()
  expect(count()).toBe(3)
})

it('coalesces event bursts without concurrent reads or reordered replies', async () => {
  const first = delayed()
  const a = { title: 'First', body: '' }
  const b = { title: 'After', body: '' }
  const { apply, count, arrive } = await pendingReads(first.response, [b])
  arrive()
  arrive()
  await settle()
  expect(count()).toBe(1)
  first.answer([a])
  await settle()
  expect(apply.mock.calls.flat(2)).toEqual([a, b])
  expect(count()).toBe(2)
})
