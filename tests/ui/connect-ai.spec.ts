import type { Page } from '@playwright/test'
import { expect, openApp, test } from './fixtures'

const calls = (page: Page, cmd: string) =>
  page.evaluate((c) => window.devotIpcCalls.filter((call) => call.cmd === c), cmd)

async function setup(page: Page, configured = false, issue: string | null = null) {
  await page.addInitScript(
    ({ connected, problem }) => {
      const client = {
        client: 'codex',
        state: connected ? 'connected' : 'notConnected',
        path: '/home/example/config.toml',
        backup: '/home/example/config.toml.devot-backup',
        missing: false,
        preview: '[mcp_servers.devot]',
        revision: 'before',
        via: 'file',
      }
      let access = {
        enabled: connected,
        scope: 'readWrite',
        backgroundStart: true,
        reachable: connected && !problem,
        problem,
      }
      window.devotIpcMocks = {
        settings_open_ai_setup: null,
        settings_mcp_setup: () => ({
          command: '/Applications/Devot.app/Contents/MacOS/devot',
          temporary: false,
          clients: [client],
        }),
        settings_ai_access_summary: { notebooks: 4, allowed: 0 },
        mcp_access_get: () => access,
        mcp_access_set: (args: unknown) => (access = { ...access, ...(args as object) }),
        settings_mcp_connect: () => {
          client.state = 'connected'
          access.enabled = true
          access.reachable = !problem
          return client
        },
        ai_access_picker_open: null,
      }
    },
    { connected: configured, problem: issue },
  )
}

test('Connect AI in the sidebar opens only the dedicated Settings flow', async ({ page }) => {
  await setup(page)
  await openApp(page)
  await page.getByRole('button', { name: 'Connect AI', exact: true }).click()
  await expect.poll(() => calls(page, 'settings_open_ai_setup')).toHaveLength(1)
  expect(await calls(page, 'settings_mcp_setup')).toEqual([])
})

test('new setup previews the exact change, starts read-only and continues to the notebook picker', async ({
  page,
}) => {
  await setup(page)
  await page.goto('/settings.html?pane=ai-setup')
  const guide = page.getByRole('dialog', { name: 'Connect AI' })
  await guide.getByRole('radio', { name: 'Codex' }).check()
  await expect(guide.getByRole('checkbox', { name: 'Allow writing' })).not.toBeChecked()
  await expect(guide).toContainText('Read Only')
  await expect(guide).toContainText('/home/example/config.toml.devot-backup')
  await expect(guide.locator('code')).toHaveText('[mcp_servers.devot]')
  expect(await calls(page, 'mcp_access_set')).toEqual([])
  expect(await calls(page, 'settings_mcp_connect')).toEqual([])
  await guide.getByRole('button', { name: 'Connect and Choose Notebooks' }).click()
  await expect.poll(() => calls(page, 'ai_access_picker_open')).toHaveLength(1)
  expect((await calls(page, 'mcp_access_set')).map((c) => c.args)).toEqual([
    { enabled: false, scope: 'read', backgroundStart: true },
  ])
  expect((await calls(page, 'settings_mcp_connect')).map((c) => c.args)).toEqual([
    { client: 'codex', revision: 'before' },
  ])
  await expect(guide).toContainText('0 of 4')
  await page.evaluate(() => {
    window.devotIpcMocks!['settings_ai_access_summary'] = { notebooks: 4, allowed: 1 }
    window.dispatchEvent(new Event('focus'))
  })
  await expect(guide.getByRole('button', { name: 'Copy Test Prompt' })).toBeVisible()
  await expect(guide).toContainText('1 of 4')
})

test('an existing client keeps its access and goes straight to choosing notebooks', async ({
  page,
}) => {
  await setup(page, true)
  await page.goto('/settings.html?pane=ai-setup')
  const guide = page.getByRole('dialog')
  await expect(guide).toContainText('Read and Write')
  await guide.getByRole('button', { name: 'Choose Notebooks', exact: true }).click()
  await expect.poll(() => calls(page, 'ai_access_picker_open')).toHaveLength(1)
  expect(await calls(page, 'settings_mcp_connect')).toEqual([])
  expect(await calls(page, 'mcp_access_set')).toEqual([])
})

test('keychain approval is not a successful connection', async ({ page }) => {
  await setup(page, true, 'E_MCP_KEYCHAIN_WAITING')
  await page.goto('/settings.html?pane=ai-setup')
  const guide = page.getByRole('dialog')
  await expect(guide).toContainText('keychain')
  await expect(guide.getByRole('button', { name: 'Copy Test Prompt' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(guide).toHaveCount(0)
  expect(await calls(page, 'ai_access_picker_open')).toEqual([])
})

test('a scope change after the preview blocks the entire write', async ({ page }) => {
  await setup(page)
  await page.goto('/settings.html?pane=ai-setup')
  const guide = page.getByRole('dialog')
  await guide.getByRole('radio', { name: 'Codex' }).check()
  await page.evaluate(() => {
    window.devotIpcMocks!['settings_ai_access_summary'] = { notebooks: 4, allowed: 2 }
  })
  await guide.getByRole('button', { name: 'Connect and Choose Notebooks' }).click()
  await expect(guide.getByRole('alert')).toContainText('Setup did not finish')
  expect(await calls(page, 'settings_mcp_connect')).toEqual([])
  expect(await calls(page, 'mcp_access_set')).toEqual([])
  expect(await calls(page, 'ai_access_picker_open')).toEqual([])
  await guide.getByRole('button', { name: 'Check Again' }).click()
  await expect(guide).toContainText('2 of 4')
  await expect(guide).toContainText('Read and Write')
})

test('a warm Settings window resumes an existing client without reconfiguring it', async ({
  page,
}) => {
  await setup(page, true)
  await page.goto('/settings.html?pane=general')
  await expect(page.getByRole('tab', { name: 'General', exact: true })).toBeVisible()
  await page.evaluate(() => {
    window.devotIpcMocks!['mcp_access_get'] = {
      enabled: false,
      scope: 'read',
      backgroundStart: false,
      reachable: false,
      problem: null,
    }
    window.dispatchEvent(new CustomEvent('devot:settings-pane', { detail: 'ai-setup' }))
  })
  const guide = page.getByRole('dialog')
  await expect(guide).toContainText('all configured clients')
  await page.evaluate(() => {
    window.devotIpcMocks!['mcp_access_set'] = () => {
      const next = {
        enabled: true,
        scope: 'read',
        backgroundStart: false,
        reachable: true,
        problem: null,
      }
      window.devotIpcMocks!['mcp_access_get'] = next
      return next
    }
  })
  await guide.getByRole('button', { name: 'Allow AI Tools' }).click()
  await expect.poll(() => calls(page, 'ai_access_picker_open')).toHaveLength(1)
  expect((await calls(page, 'mcp_access_set')).map((c) => c.args)).toEqual([
    { enabled: true, scope: 'read', backgroundStart: false },
  ])
  expect(await calls(page, 'settings_mcp_connect')).toEqual([])
})

test('a failed read-only save cannot trigger connection or sharing', async ({ page }) => {
  await setup(page)
  await page.goto('/settings.html?pane=ai-setup')
  const guide = page.getByRole('dialog')
  await guide.getByRole('radio', { name: 'Codex' }).check()
  await page.evaluate(() => {
    window.devotIpcMocks!['mcp_access_set'] = { error: 'E_MCP_ACCESS_WRITE_FAILED' }
  })
  await guide.getByRole('button', { name: 'Connect and Choose Notebooks' }).click()
  await expect(guide.getByRole('alert')).toBeVisible()
  expect(await calls(page, 'settings_mcp_connect')).toEqual([])
  expect(await calls(page, 'ai_access_picker_open')).toEqual([])
})

test('write access on a first connection needs an explicit choice', async ({ page }) => {
  await setup(page)
  await page.goto('/settings.html?pane=ai-setup')
  const guide = page.getByRole('dialog')
  await guide.getByRole('radio', { name: 'Codex' }).check()
  await guide.getByRole('checkbox', { name: 'Allow writing' }).check()
  await expect(guide).toContainText('Read and Write')
  expect(await calls(page, 'settings_mcp_connect')).toEqual([])
  await guide.getByRole('button', { name: 'Connect and Choose Notebooks' }).click()
  await expect.poll(() => calls(page, 'ai_access_picker_open')).toHaveLength(1)
  expect(await calls(page, 'mcp_access_set')).toEqual([])
  expect(await calls(page, 'settings_mcp_connect')).toHaveLength(1)
})
