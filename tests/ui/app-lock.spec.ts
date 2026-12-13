import { expect, test } from './fixtures'

test('App Lock reflects only confirmed changes on this Mac', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 680 })
  await page.addInitScript(() => {
    window.devotEditorSettings = { iconStyle: 'lucide' }
    let attempts = 0
    window.devotIpcMocks = {
      app_lock_get: false,
      app_lock_set: ({ enabled }: { enabled: boolean }) => {
        if (++attempts === 1) throw 'E_APP_LOCK_AUTH'
        return enabled
      },
    }
  })
  await page.goto('/settings.html')
  const toggle = page.getByRole('switch', { name: 'App Lock' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(page.getByText('Authentication failed or was cancelled. Try again.')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await page.screenshot({ path: testInfo.outputPath('app-lock.png'), animations: 'disabled' })
  await toggle.click()
  await expect(toggle).not.toBeChecked()
})
