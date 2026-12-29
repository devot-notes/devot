import { sleep } from '../../../src/core/sleep'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { proxy } from 'comlink'
import {
  listBackups,
  onRestoreElsewhere,
  pauseForPeer,
  restoreBackup,
} from '../../../src/renderer/src/backups'
import { startCore, stopCore } from '../../../src/renderer/src/core-client'
import { invoke } from '../../../src/renderer/src/ipc'

const step = (name: string) => invoke<boolean>('smoke_step', { step: name })
const fail = (error: unknown) =>
  step(error instanceof Error && /^E_[A-Z_]+$/.test(error.message) ? error.message : 'failed')

async function run() {
  const primary = getCurrentWebviewWindow().label === 'main'
  const core = await startCore(
    (problems) => {
      if (problems.length) void step(problems[0]!.code)
    },
    undefined,
    fail,
    { lean: !primary },
  )
  if (primary) {
    while (!(await step('waiting'))) await sleep(20)
    await step('locked')
    for (const command of ['library_revision', 'library_health', 'retry_attachment_text']) {
      try {
        await invoke(command)
        return step('unexpected-access')
      } catch (error) {
        if (!(error instanceof Error && error.message === 'E_APP_LOCKED')) throw error
      }
    }
    await step('unlocked')
    await invoke('library_revision')
    await invoke('library_health')
    if ((await invoke('retry_attachment_text')) !== 0) return step('queue')
    const snapshot = (await listBackups()).backups[0]!
    await restoreBackup(snapshot.id, core)
    if ((await core.list()).length) return step('stale')
    return step('restored')
  }
  if (sessionStorage.getItem('prepared')) {
    if ((await core.list()).length) return step('stale')
    return step('reloaded')
  }
  let release = () => {}
  const reading = new Promise<void>((resolve) => {
    release = resolve
  })
  onRestoreElsewhere(async (signal) => {
    try {
      const paused = pauseForPeer(core, signal)
      await step('prepared')
      release()
      await paused
      if ((await core.list()).length !== 1) throw new Error('E_BOUNDARY')
      sessionStorage.setItem('prepared', 'yes')
      await step('stopped')
      return () => stopCore(core)
    } catch (error) {
      await fail(error)
      throw error
    }
  })
  await core.importMarkdown(
    {
      id: 1,
      name: 'fixture',
      kind: 'files',
      skipped: [],
      images: [],
      files: ['first.md', 'second.md'].map((path) => ({ path, bytes: 10 })),
    },
    null,
    proxy({
      async read(path: string) {
        if (path !== 'first.md') await step('second')
        await step('reading')
        await reading
        return 'fixture'
      },
      async attach() {
        throw new Error('E_UNEXPECTED_ATTACHMENT')
      },
    }),
    proxy(async (done: number) => {
      if (done) await step('file-done')
    }),
  )
  await step('import-finished')
}
void run().catch(fail)
