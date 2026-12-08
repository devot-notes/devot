import type { Page } from '@playwright/test'
import { expect, openSettings, test } from './fixtures'

// Settings > Plugins > Official Plugins. Rust is faked in the page: it lists the index and stages a listed plugin's
// archive for the same review as a picked package (src-tauri/src/plugins/catalog.rs).

const offered = (offer: string, installed: string | null = null) => ({
  id: 'online.devot.charts',
  name: 'Charts',
  version: '1.1.0',
  description: 'Draws chart code blocks.',
  author: 'Devot',
  permissions: ['preview'],
  installed,
  offer,
})

const manifest = {
  id: 'online.devot.charts',
  name: 'Charts',
  version: '1.1.0',
  apiVersion: 1,
  description: 'Draws chart code blocks.',
  author: 'Devot',
  main: 'main.js',
  permissions: ['preview'],
  contributes: { previewRenderers: [{ id: 'chart', language: 'chart' }] },
}

async function fakeRust(page: Page, list: unknown[] | { error: string }) {
  await page.addInitScript(
    ({ offers, staged }) => {
      const w = window
      w.devotPlugins = []
      w.devotIpcMocks = {
        ...w.devotIpcMocks,
        plugins_list: () => w.devotPlugins,
        plugin_catalog: offers,
        plugin_catalog_stage: () => ({ token: 9, manifest: staged, replaces: null }),
        plugin_install_confirm: () => {
          const installed = { manifest: staged, enabled: true, granted: staged.permissions }
          w.devotPlugins = [installed]
          w.devotIpcMocks = {
            ...w.devotIpcMocks,
            plugin_catalog: [
              { ...(offers as object[])[0], installed: '1.1.0', offer: 'installed' },
            ],
          }
          window.dispatchEvent(new CustomEvent('devot:plugins-changed'))
          return installed
        },
        plugin_install_cancel: () => null,
        plugin_offer_take: () => {
          const id = w.devotPluginOffer ?? null
          w.devotPluginOffer = undefined
          return id
        },
      }
    },
    { offers: list, staged: manifest },
  )
}

const calls = (page: Page, cmd: string) =>
  page.evaluate((c) => window.devotIpcCalls.filter((x) => x.cmd === c).map((x) => x.args), cmd)

const official = (page: Page) => page.getByRole('list', { name: 'Official plugins' })

test('separates color themes from functional plugins, including mixed-permission packages', async ({
  page,
}) => {
  await fakeRust(page, [
    offered('install'),
    {
      ...offered('install'),
      id: 'online.devot.theme-github',
      name: 'GitHub',
      permissions: ['themes'],
    },
    {
      ...offered('install'),
      id: 'com.example.mixed',
      name: 'Mixed',
      permissions: ['themes', 'commands'],
    },
  ])
  await openSettings(page, 'Plugins')
  await expect(official(page).getByRole('listitem')).toHaveCount(2)
  await expect(official(page)).toContainText('Mixed')
  await expect(official(page)).not.toContainText('GitHub')
  const themes = page.getByRole('list', { name: 'Official themes' })
  await expect(themes.getByRole('listitem')).toHaveCount(1)
  await expect(themes).toContainText('GitHub')
  await expect(themes.getByRole('button', { name: 'Install GitHub' })).toBeVisible()
  await expect(page.getByText('No themes are installed.')).toBeVisible()
})

test('manages installed themes separately and links to Appearance to choose their colors', async ({
  page,
}) => {
  await fakeRust(page, [])
  await page.addInitScript((base) => {
    const theme = {
      ...base,
      id: 'online.devot.theme-github',
      name: 'GitHub',
      apiVersion: 2,
      permissions: ['themes'],
      contributes: {
        themes: [
          { id: 'light', title: 'GitHub Light', appearance: 'light', path: 'light.json' },
          { id: 'dark', title: 'GitHub Dark', appearance: 'dark', path: 'dark.json' },
        ],
      },
    }
    const installed = [
      { manifest: base, enabled: true, granted: base.permissions },
      { manifest: theme, enabled: true, granted: theme.permissions },
    ]
    window.devotIpcMocks = {
      ...window.devotIpcMocks,
      plugins_list: () => installed,
      plugin_set_enabled: (args: { id: string; enabled: boolean }) => {
        installed.find((p) => p.manifest.id === args.id)!.enabled = args.enabled
        window.dispatchEvent(new CustomEvent('devot:plugins-changed'))
        return null
      },
      plugin_remove: (args: { id: string }) => {
        installed.splice(
          installed.findIndex((p) => p.manifest.id === args.id),
          1,
        )
        window.dispatchEvent(new CustomEvent('devot:plugins-changed'))
        return null
      },
    }
  }, manifest)
  await openSettings(page, 'Plugins')
  await expect(page.getByRole('list', { name: 'Installed plugins' })).not.toContainText('GitHub')
  const themes = page.getByRole('list', { name: 'Installed themes' })
  await expect(themes).toContainText('GitHub Light')
  await expect(themes).toContainText('GitHub Dark')
  const toggle = themes.getByRole('switch', { name: 'Turn GitHub on or off' })
  await toggle.uncheck()
  await expect(toggle).not.toBeChecked()
  await themes.getByRole('button', { name: 'Remove GitHub' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByText('No themes are installed.')).toBeVisible()
  await page.getByRole('button', { name: 'Choose a Theme…' }).click()
  await expect(page.getByRole('tab', { name: 'Appearance', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
})

test('installs an official plugin after the same review as a picked one', async ({ page }) => {
  await fakeRust(page, [offered('install')])
  await openSettings(page, 'Plugins')
  const row = official(page).getByRole('listitem').first()
  await expect(row).toContainText('Charts')
  await expect(row).toContainText('Version 1.1.0 by Devot')
  await row.getByRole('button', { name: 'Install Charts' }).click()
  const review = page.getByRole('dialog', { name: 'Install “Charts”?' })
  await expect(review.getByRole('listitem')).toHaveText([
    'Draw code blocks of its languages in the preview',
  ])
  expect(await calls(page, 'plugin_catalog_stage')).toEqual([{ id: 'online.devot.charts' }])
  await review.getByRole('button', { name: 'Install' }).click()
  await expect(review).toBeHidden()
  expect(await calls(page, 'plugin_install_confirm')).toEqual([{ token: 9 }])
  await expect(row).toContainText('Installed')
  await expect(row.getByRole('button')).toHaveCount(0)
  await expect(
    page.getByRole('list', { name: 'Installed plugins' }).getByRole('listitem').first(),
  ).toContainText('Charts')
})

test('offers an update and says when Devot is too old', async ({ page }) => {
  await fakeRust(page, [
    offered('update', '1.0.0'),
    { ...offered('needsNewerApp'), id: 'online.devot.later', name: 'Later' },
  ])
  await openSettings(page, 'Plugins')
  await expect(
    official(page).getByRole('button', { name: 'Update Charts to version 1.1.0' }),
  ).toBeVisible()
  const later = official(page).getByRole('listitem').nth(1)
  await expect(later).toContainText('Needs a newer Devot')
  await expect(later.getByRole('button')).toHaveCount(0)
})

test('centres each row’s button, state, switch and Remove… in the row, clear of its edges', async ({
  page,
}) => {
  await fakeRust(page, [offered('install')])
  await openSettings(page, 'Plugins')
  await official(page).getByRole('button', { name: 'Install Charts' }).click()
  await page
    .getByRole('dialog', { name: 'Install “Charts”?' })
    .getByRole('button', { name: 'Install' })
    .click()
  const installed = page
    .getByRole('list', { name: 'Installed plugins' })
    .getByRole('listitem')
    .first()
  const middle = async (l: import('@playwright/test').Locator) => {
    const box = await l.boundingBox()
    return box!.y + box!.height / 2
  }
  const offeredRow = official(page).getByRole('listitem').first()
  await expect(offeredRow).toContainText('Installed')
  const rows = [
    [offeredRow, offeredRow.locator('.plugin-offer-state')],
    [installed, installed.getByRole('button', { name: 'Remove Charts' })],
    [installed, installed.getByRole('switch')],
  ] as const
  for (const [row, control] of rows)
    expect(Math.abs((await middle(control)) - (await middle(row)))).toBeLessThanOrEqual(1)
  const remove = await installed.getByRole('button', { name: 'Remove Charts' }).boundingBox()
  const toggle = await installed.getByRole('switch').boundingBox()
  expect(remove!.x + remove!.width).toBeLessThanOrEqual(toggle!.x)
})

test('the row being fetched says so, and no other can start until it is in', async ({ page }) => {
  await fakeRust(page, [
    offered('install'),
    { ...offered('install'), id: 'online.devot.mdx', name: 'MDX' },
  ])
  await page.addInitScript(() => {
    const w = window as Window & { devotReleaseStage?: () => void }
    const stage = w.devotIpcMocks!['plugin_catalog_stage'] as () => unknown
    w.devotIpcMocks = {
      ...w.devotIpcMocks,
      plugin_catalog_stage: () =>
        new Promise((resolve) => {
          w.devotReleaseStage = () => resolve(stage())
        }),
    }
  })
  await openSettings(page, 'Plugins')
  const charts = official(page).getByRole('button', { name: 'Install Charts' })
  const mdx = official(page).getByRole('button', { name: 'Install MDX' })
  await charts.click()
  await expect(charts).toHaveText('Downloading…')
  await expect(charts).toBeDisabled()
  await expect(mdx).toHaveText('Install…')
  await expect(mdx).toBeDisabled()
  await page.evaluate(() =>
    (window as Window & { devotReleaseStage?: () => void }).devotReleaseStage?.(),
  )
  await expect(page.getByRole('dialog', { name: 'Install “Charts”?' })).toBeVisible()
  await expect(charts).toHaveText('Install…')
})

test('says when the list cannot be loaded and tries again', async ({ page }) => {
  await fakeRust(page, { error: 'E_PLUGIN_INDEX_UNAVAILABLE' })
  await openSettings(page, 'Plugins')
  await expect(page.getByText(/The official plugins could not be listed/)).toBeVisible()
  await page.evaluate(() => {
    window.devotIpcMocks = { ...window.devotIpcMocks, plugin_catalog: [] }
  })
  await page.getByRole('button', { name: 'Try Again' }).click()
  await expect(page.getByText(/could not be listed/)).toBeHidden()
  const empty = page.getByText('No plugins are available.', { exact: true })
  await expect(empty).toBeVisible()
  await expect(official(page)).toHaveCount(0)
  expect((await calls(page, 'plugin_catalog')).length).toBe(2)
})

test('shows the review a plugin link asked for once the list is in', async ({ page }) => {
  await page.addInitScript(() => {
    window.devotPluginOffer = 'online.devot.charts'
  })
  await fakeRust(page, [offered('install')])
  await openSettings(page, 'Plugins')
  await expect(page.getByRole('dialog', { name: 'Install “Charts”?' })).toBeVisible()
  expect(await calls(page, 'plugin_catalog_stage')).toEqual([{ id: 'online.devot.charts' }])
})

test('shows a later link’s review in an open Settings, and says when it names no official plugin', async ({
  page,
}) => {
  await fakeRust(page, [offered('install')])
  await openSettings(page, 'Plugins')
  await expect(official(page)).toBeVisible()
  await page.evaluate(() => {
    window.devotPluginOffer = 'online.devot.missing'
    window.dispatchEvent(new CustomEvent('devot:plugin-offer'))
  })
  await expect(page.getByRole('alert')).toHaveText('That link names no official plugin.')
  await page.evaluate(() => {
    window.devotPluginOffer = 'online.devot.charts'
    window.dispatchEvent(new CustomEvent('devot:plugin-offer'))
  })
  await expect(page.getByRole('dialog', { name: 'Install “Charts”?' })).toBeVisible()
})
