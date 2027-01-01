import { expect, test, reloadApp } from './fixtures'
import { holdLateReplies, releaseLateReplies, slowCore } from './slowCore'

// The tests' libraries start empty unless a test asks for the Getting started notes (core/welcome.ts).

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    ;(globalThis as { devotSeedWelcome?: boolean }).devotSeedWelcome = true
  })
  await page.goto('/')
})

test('a new library starts with the welcome note and the Markdown example', async ({ page }) => {
  await expect(page.getByText('Getting started').first()).toBeVisible()
  await expect(page.getByText('Welcome to Devot').first()).toBeVisible()
  await expect(page.getByText('The Long Way Home').first()).toBeVisible()
})

test('New Notebook is visible before hovering over the sidebar', async ({ page }) => {
  await page.getByText('Welcome to Devot').first().hover()
  const create = page.getByRole('button', { name: 'New Notebook' })
  const search = page.getByRole('button', { name: 'Search Notebooks' })
  await expect(create).toBeVisible()
  await expect(create).toHaveCSS('opacity', '1')
  await expect(search).toHaveCSS('opacity', '0')
  await page.getByText('Notebooks', { exact: true }).hover()
  await expect(search).toHaveCSS('opacity', '1')
})

test('the example shows a code block with its title and language mark', async ({ page }) => {
  await page.getByText('The Long Way Home').first().click()
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Split' })
    .click()
  const preview = page.getByRole('article', { name: 'Preview' })
  const head = preview.locator('.code-header', { hasText: 'flight.ts' })
  await expect(head).toHaveCount(1)
  await expect(head.locator('svg.code-lang-icon path')).toHaveCount(1)
  await expect(preview.locator('.code-header', { hasText: 'Shell' })).toHaveCount(1)
  await expect(preview.locator('img').first()).toBeVisible()
  await expect(preview.locator('table')).toHaveCount(2)
  await expect(preview.locator('[data-devot-island="mermaid"]')).toHaveCount(2)
})

test('find the first saved note from the keyboard without landing on a sample row', async ({
  page,
}) => {
  const rows = page.getByRole('listbox', { name: 'Notes' }).getByRole('option')
  await expect(rows).toHaveCount(2)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  const body = page.getByRole('textbox', { name: 'Note body' })
  await expect(body).toBeFocused()
  const words = 'Pack the telescope'
  await page.keyboard.insertText(words)
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('devot.test.notes')))
    .toContain(words)

  await slowCore(page, ['search'])
  await reloadApp(page)
  await expect(rows).toHaveCount(3)
  await rows.filter({ hasText: 'Welcome to Devot' }).click()
  const title = page.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('Welcome to Devot')
  await holdLateReplies(page)
  await page.keyboard.press('Meta+Shift+KeyF')
  const field = page.getByRole('searchbox', { name: 'Search notes' })
  await expect(field).toBeFocused()
  await page.keyboard.insertText('telescope')
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as { devotHeldReplies?: unknown[] }).devotHeldReplies?.length ?? 0,
      ),
    )
    .toBeGreaterThan(0)
  await page.keyboard.press('Enter')
  await expect(field).toBeFocused()
  await releaseLateReplies(page)
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toBeFocused()
  await expect(title).toHaveValue('Welcome to Devot')
  await page.keyboard.press('Meta+Enter')
  await expect(body).toBeFocused()
  await expect(body).toContainText(words)
})
