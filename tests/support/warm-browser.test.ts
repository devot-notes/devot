import type { Browser, BrowserContext } from '@playwright/test'
import { afterEach, expect, it, vi } from 'vitest'
import { warmBrowser, WARM_BROWSER_TIMEOUT } from './warm-browser'

vi.mock('node:child_process', () => ({
  execFile: (
    _file: string,
    _args: unknown,
    _options: unknown,
    done: (error: null, stdout: string) => void,
  ) =>
    done(
      null,
      `5 ${process.pid} Sl /playwright/MiniBrowser\n6 5 S WebKitWebProcess\n7 1 S unrelated\n`,
    ),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const browserWithPage = (newPage: () => Promise<unknown>) => {
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const browser = {
    newContext: vi
      .fn<() => Promise<BrowserContext>>()
      .mockResolvedValue({ newPage, close } as unknown as BrowserContext),
    isConnected: () => true,
    browserType: () => ({ name: () => 'webkit' }),
  } as unknown as Browser
  return { browser, close }
}

it('warms and closes a page without printing diagnostics on success', async () => {
  vi.useFakeTimers()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { browser, close } = browserWithPage(async () => undefined)
  await warmBrowser(browser)
  await vi.advanceTimersByTimeAsync(WARM_BROWSER_TIMEOUT)
  expect(close).toHaveBeenCalledOnce()
  expect(log).not.toHaveBeenCalled()
})

it('reports the outstanding browser operation and connection state before the fixture times out', async () => {
  vi.useFakeTimers()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  let release!: () => void
  const { browser } = browserWithPage(() => new Promise<void>((resolve) => (release = resolve)))
  const running = warmBrowser(browser)
  await vi.advanceTimersByTimeAsync(WARM_BROWSER_TIMEOUT - 1)
  const output = log.mock.calls.flat().join(' ')
  expect(output).toContain('D_WARM_BROWSER')
  expect(output).toContain('"connected":true')
  expect(output).toContain('"phase":"context.newPage"')
  expect(output).not.toContain('"phase":"context.close"')
  expect(output).toContain('"name":"MiniBrowser"')
  expect(output).toContain('"name":"WebKitWebProcess"')
  expect(output).not.toContain('unrelated')
  release()
  await running
})

it('logs the failed phase without replacing the setup error', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const failure = new Error('page creation failed')
  const { browser } = browserWithPage(() => Promise.reject(failure))
  await expect(warmBrowser(browser)).rejects.toBe(failure)
  expect(log.mock.calls.flat().join(' ')).toContain('"reason":"setup-error"')
})
