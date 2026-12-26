// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { followLibraryRevision } from './libraryRevision'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('recovers a dropped event on focus or while visible and ignores repeated samples', async () => {
  let version = '0/0/1'
  const reload = vi.fn<() => void>()
  const stop = followLibraryRevision(async () => version, reload)
  try {
    await vi.advanceTimersByTimeAsync(60000)
    expect(reload).not.toHaveBeenCalled()
    version = '0/1/1'
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledOnce()
    version = '0/1/2'
    await vi.advanceTimersByTimeAsync(120000)
    expect(reload).toHaveBeenCalledTimes(2)
  } finally {
    stop()
  }
})

it('recovers a blind baseline and ignores late replies after teardown', async () => {
  const reload = vi.fn<() => void>()
  let resolve = (_value: string) => {}
  const read = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error('E_APP_LOCKED'))
    .mockResolvedValueOnce('0/1/1')
    .mockImplementation(
      () =>
        new Promise<string>((done) => {
          resolve = done
        }),
    )
  const stop = followLibraryRevision(read, reload)
  await vi.advanceTimersByTimeAsync(60000)
  expect(reload).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(120000)
  expect(read).toHaveBeenCalledTimes(3)
  stop()
  resolve('0/2/1')
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(60000)
  expect(read).toHaveBeenCalledTimes(3)
  expect(reload).toHaveBeenCalledOnce()
})
