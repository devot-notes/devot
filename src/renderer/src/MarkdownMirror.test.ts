// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderHook, unmountAll } from '../../../tests/support/render-hook'
import type { Core } from './core-client'
import { MIRROR_OFF, type MirrorStatus } from './mirror'
import { useMarkdownMirror } from './MarkdownMirror'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', false))
vi.mock('./mirror', async (original) => ({
  ...(await original<typeof import('./mirror')>()),
  startMirrorStatus: () => {},
  useMirrorStatus: () => status,
}))

let status: MirrorStatus
const folder = (generation: number): MirrorStatus => ({
  ...MIRROR_OFF,
  folder: '/notes',
  generation,
})

const fake = () => ({
  startMirror: vi.fn<() => Promise<void>>(async () => {}),
  mirrorReconcile: vi.fn<(generation: number) => Promise<void>>(async () => {}),
  mirrorWake: vi.fn<() => Promise<void>>(async () => {}),
  mirrorRescan: vi.fn<() => Promise<void>>(async () => {}),
  mirrorStop: vi.fn<() => Promise<void>>(async () => {}),
})

type Props = { core: ReturnType<typeof fake>; ready: boolean }
const render = (props: Props, strict = false) =>
  renderHook(({ core, ready }: Props) => useMarkdownMirror(core as unknown as Core, ready), {
    props,
    strict,
  })

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  status = MIRROR_OFF
})

afterEach(() => {
  unmountAll()
  vi.useRealTimers()
})

it('never loads the mirror service or wakes it without a configured folder', async () => {
  const core = fake()
  const hook = render({ core, ready: false })
  hook.rerender({ core, ready: true })
  await advance(5_000)
  window.dispatchEvent(new Event('focus'))
  expect(core.startMirror).not.toHaveBeenCalled()
  expect(core.mirrorReconcile).not.toHaveBeenCalled()
  expect(core.mirrorWake).not.toHaveBeenCalled()
  expect(core.mirrorStop).not.toHaveBeenCalled()
})

it('starts only once after restore, delays its launch pass and stops listening while off', async () => {
  const core = fake()
  const hook = render({ core, ready: false })
  status = folder(2)
  hook.rerender({ core, ready: false })
  expect(core.startMirror).not.toHaveBeenCalled()
  hook.rerender({ core, ready: true })
  await advance(0)
  expect(core.startMirror).toHaveBeenCalledOnce()
  expect(core.mirrorReconcile).not.toHaveBeenCalled()
  await advance(2_000)
  expect(core.mirrorReconcile).toHaveBeenCalledExactlyOnceWith(2)
  window.dispatchEvent(new Event('focus'))
  expect(core.mirrorWake).toHaveBeenCalledOnce()
  status = MIRROR_OFF
  hook.rerender({ core, ready: true })
  window.dispatchEvent(new Event('focus'))
  expect(core.mirrorStop).toHaveBeenCalledOnce()
  expect(core.mirrorWake).toHaveBeenCalledOnce()
  status = folder(4)
  hook.rerender({ core, ready: true })
  await advance(0)
  expect(core.startMirror).toHaveBeenCalledOnce()
  expect(core.mirrorReconcile).toHaveBeenLastCalledWith(4)
})

it('starts the replacement core once and never sends it a pass meant for an earlier core', async () => {
  status = folder(4)
  const core = fake()
  const hook = render({ core, ready: true }, true)
  await advance(0)
  expect(core.startMirror).toHaveBeenCalledOnce()
  const next = fake()
  hook.rerender({ core: next, ready: true })
  await advance(0)
  expect(next.startMirror).toHaveBeenCalledOnce()
  expect(next.mirrorReconcile).not.toHaveBeenCalled()
  await advance(2_000)
  expect(core.mirrorReconcile).not.toHaveBeenCalled()
  expect(next.mirrorReconcile).toHaveBeenCalledExactlyOnceWith(4)
})

it('does not reconcile an obsolete generation if the folder is turned off during preparation', async () => {
  status = folder(1)
  const core = fake()
  let ready: (() => void) | undefined
  core.startMirror.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        ready = resolve
      }),
  )
  const hook = render({ core, ready: true })
  status = MIRROR_OFF
  hook.rerender({ core, ready: true })
  ready?.()
  await advance(5_000)
  expect(core.mirrorReconcile).not.toHaveBeenCalled()
  status = folder(3)
  hook.rerender({ core, ready: true })
  await advance(0)
  await advance(2_000)
  expect(core.startMirror).toHaveBeenCalledOnce()
  expect(core.mirrorReconcile).toHaveBeenCalledExactlyOnceWith(3)
})

it('reports a failed preparation once and retries after a later activation', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const core = fake()
    core.startMirror.mockRejectedValueOnce(new Error('Private detail'))
    status = folder(2)
    const hook = render({ core, ready: true }, true)
    await advance(0)
    expect(warn).toHaveBeenCalledExactlyOnceWith('W_MIRROR_START_FAILED')
    status = MIRROR_OFF
    hook.rerender({ core, ready: true })
    status = folder(3)
    hook.rerender({ core, ready: true })
    await advance(0)
    await advance(2_000)
    expect(core.startMirror).toHaveBeenCalledTimes(2)
    expect(core.mirrorReconcile).toHaveBeenCalledExactlyOnceWith(3)
  } finally {
    warn.mockRestore()
  }
})
