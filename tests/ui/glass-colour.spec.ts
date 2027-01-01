import type { Locator, Page } from '@playwright/test'
import { expect, openApp, test } from './fixtures'

/** A token as the page paints it, so the comparison holds in any appearance. */
const token = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const { document, getComputedStyle } = window
    const probe = document.createElement('span')
    probe.style.color = `var(${variable})`
    document.body.appendChild(probe)
    const { color } = getComputedStyle(probe)
    probe.remove()
    return color
  }, name)

/** An icon is a mask painted with its background (SF Symbols) or an SVG in its colour (Lucide). */
const iconColour = (icon: Locator) =>
  icon.evaluate((el) => {
    const { getComputedStyle } = window
    const style = getComputedStyle(el)
    return el.classList.contains('icon-svg') ? style.color : style.backgroundColor
  })

const sourceIcon = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Sidebar' })
    .locator('.source', { hasText: name })
    .locator('.icon, .icon-svg')
    .first()

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`${colorScheme} appearance`, () => {
    test.use({ colorScheme })

    test('sidebar icons are secondary, the selected one accent, and counts tertiary', async ({
      page,
    }) => {
      await page.goto('/')
      const allNotes = sourceIcon(page, 'All Notes')
      await expect(allNotes).toBeVisible()
      const secondary = await token(page, '--color-text-secondary')
      const accent = await token(page, '--color-accent-text')
      const sidebar = page.getByRole('navigation', { name: 'Sidebar' })

      await expect.poll(() => iconColour(allNotes)).toBe(accent)
      await expect.poll(() => iconColour(sourceIcon(page, 'Templates'))).toBe(secondary)
      await expect(sidebar.locator('.source-count').first()).toHaveCSS(
        'color',
        await token(page, '--color-text-tertiary'),
      )
      await expect
        .poll(() => iconColour(sourceIcon(page, 'Active')))
        .toBe(await token(page, '--color-status-active-mark'))

      await sidebar.locator('.source', { hasText: 'Templates' }).click()
      await expect.poll(() => iconColour(sourceIcon(page, 'Templates'))).toBe(accent)
      await expect.poll(() => iconColour(allNotes)).toBe(secondary)
    })

    test('a selected status keeps its status colour', async ({ page }) => {
      await page.goto('/')
      const active = sourceIcon(page, 'Active')
      await expect(active).toBeVisible()
      await page
        .getByRole('navigation', { name: 'Sidebar' })
        .locator('.source', { hasText: 'Active' })
        .click()
      await expect
        .poll(() => iconColour(active))
        .toBe(await token(page, '--color-status-active-mark'))
    })

    test('only the active view segment in the toolbar is accent', async ({ page }) => {
      await page.goto('/')
      await page.getByRole('button', { name: 'New Note', exact: true }).click()
      const modes = page.getByRole('group', { name: 'View mode' })
      await modes.getByRole('button', { name: 'Preview', exact: true }).click()
      const accent = await token(page, '--color-accent-text')
      const secondary = await token(page, '--color-text-secondary')
      await expect(modes.getByRole('button', { name: 'Preview', exact: true })).toHaveCSS(
        'color',
        accent,
      )
      await expect(modes.getByRole('button', { name: 'Split', exact: true })).toHaveCSS(
        'color',
        secondary,
      )
      const focus = page.locator('.toolbar .tool[aria-pressed]').first()
      await focus.click()
      await expect(focus).toHaveAttribute('aria-pressed', 'true')
      await expect(focus).toHaveCSS('color', secondary)
    })

    test('higher contrast removes blur without moving the toolbar or sidebar', async ({ page }) => {
      await page.emulateMedia({ colorScheme, contrast: 'no-preference', reducedMotion: 'reduce' })
      await openApp(page)
      await page.getByRole('button', { name: 'New Note', exact: true }).click()
      await expect
        .poll(() => token(page, '--color-surface-editor'))
        .toBe(colorScheme === 'dark' ? 'rgb(10, 10, 10)' : 'rgb(255, 255, 255)')
      const sample = () =>
        page
          .locator('.sidebar,.toolbar .tool,.toolbar .trail-history,.toolbar .segmented')
          .evaluateAll((els) =>
            els.map((el) => {
              const box = el.getBoundingClientRect()
              const style = getComputedStyle(el)
              return {
                filter: style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter'),
                box: [box.x, box.y, box.width, box.height],
              }
            }),
          )
      await expect(page.locator('.toolbar .segmented')).toBeVisible()
      await expect(page.locator('.toolbar .note-more')).toBeVisible()
      await expect(page.getByRole('textbox', { name: 'Note body' })).toBeVisible()
      const normal = await sample()
      expect(normal.some((el) => el.filter && el.filter !== 'none')).toBe(true)
      await expect(page.locator('.toolbar .trail-history > .tool').first()).toHaveCSS(
        'backdrop-filter',
        'none',
      )
      expect(
        await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
      ).toBe(true)
      await page.emulateMedia({ colorScheme, contrast: 'more', reducedMotion: 'reduce' })
      expect(await page.evaluate(() => matchMedia('(prefers-contrast: more)').matches)).toBe(true)
      await expect.poll(async () => (await sample()).every((el) => el.filter === 'none')).toBe(true)
      expect((await sample()).map((el) => el.box)).toEqual(normal.map((el) => el.box))
    })
  })
}
