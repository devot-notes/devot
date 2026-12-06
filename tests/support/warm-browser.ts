import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import type { Browser } from '@playwright/test'

export const WARM_BROWSER_TIMEOUT = 60_000

function logBrowserProcesses() {
  execFile('ps', ['-e', '-o', 'pid=,ppid=,stat=,comm='], { timeout: 2_000 }, (error, stdout) => {
    if (error) {
      console.error('D_WARM_BROWSER_PROCESSES unavailable')
      return
    }
    const children = new Map<number, { pid: number; state: string; name: string }[]>()
    for (const line of stdout.trim().split('\n')) {
      const [pid, parent, state, ...name] = line.trim().split(/\s+/)
      if (!pid || !parent || !state || !name.length) continue
      const siblings = children.get(Number(parent)) ?? []
      siblings.push({ pid: Number(pid), state, name: basename(name.join(' ')) })
      children.set(Number(parent), siblings)
    }
    const descendants = (pid: number): unknown[] =>
      (children.get(pid) ?? [])
        .filter((child) => child.pid !== pid)
        .map((child) => ({ ...child, children: descendants(child.pid) }))
    console.error(
      'D_WARM_BROWSER_PROCESSES',
      JSON.stringify({ worker: process.pid, children: descendants(process.pid) }),
    )
  })
}

export async function warmBrowser(browser: Browser): Promise<void> {
  const start = performance.now()
  const phases: { phase: string; ms: number }[] = []
  const mark = (phase: string) => phases.push({ phase, ms: Math.round(performance.now() - start) })
  const report = (reason: string) => {
    console.error(
      'D_WARM_BROWSER',
      JSON.stringify({
        reason,
        worker: process.pid,
        browser: browser.browserType().name(),
        connected: browser.isConnected(),
        elapsedMs: Math.round(performance.now() - start),
        phases,
      }),
    )
    logBrowserProcesses()
  }
  const stalled = setTimeout(() => report('approaching-timeout'), WARM_BROWSER_TIMEOUT - 5_000)
  stalled.unref()
  try {
    mark(browser.isConnected() ? 'browser.connected' : 'browser.disconnected')
    mark('browser.newContext')
    const context = await browser.newContext()
    mark('context.newPage')
    await context.newPage()
    mark('context.close')
    await context.close()
  } catch (error) {
    report('setup-error')
    throw error
  } finally {
    clearTimeout(stalled)
  }
}
