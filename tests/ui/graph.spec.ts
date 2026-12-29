import type { Page } from '@playwright/test'
import { changeEditorSettingsElsewhere, expect, openApp, pickNoteMore, test } from './fixtures'

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Sidebar' })
const noteRows = (page: Page) => page.getByRole('listbox', { name: 'Notes' }).getByRole('option')
const titleField = (page: Page) => page.getByRole('textbox', { name: 'Title' })
const bodyField = (page: Page) => page.getByRole('textbox', { name: 'Note body' })
const popup = (page: Page) => page.locator('.cm-tooltip-autocomplete')

const MISSING_NOTE_ID = '01950000-0000-7000-8000-000000000099'

async function createNote(page: Page, title: string, body = '', tag?: string) {
  const before = await noteRows(page).count()
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await expect(noteRows(page)).toHaveCount(before + 1)
  await titleField(page).fill(title)
  if (body) {
    await bodyField(page).click()
    await page.keyboard.insertText(body)
  }
  if (tag) {
    const tagField = page.getByRole('combobox', { name: 'Add Tag' })
    await tagField.fill(tag)
    await tagField.press('Enter')
    await expect(
      sidebar(page).getByRole('button', { name: new RegExp(`^${tag} \\d+$`) }),
    ).toBeVisible()
  }
}

async function insertNoteLink(page: Page, targetTitle: string) {
  await bodyField(page).click()
  await page.keyboard.type('[[')
  await page.keyboard.insertText(targetTitle)
  const option = popup(page).getByRole('option', { name: targetTitle, exact: true })
  await expect(option).toBeVisible()
  await option.click()
  await expect(popup(page)).toBeHidden()
}

test('permanent Graph View opens from the sidebar, filters, zooms without snapping back, blocks hidden selection commands, and opens via keyboard', async ({
  page,
}) => {
  await openApp(page)
  await createNote(page, 'Beta', 'Connected target')
  await createNote(page, 'Alone', 'Standalone thought')
  await createNote(page, 'Alpha', '', 'research')
  await insertNoteLink(page, 'Beta')
  await page.keyboard.insertText(` and [Ghost](devot://note/${MISSING_NOTE_ID})`)

  const graphBtn = sidebar(page).getByRole('button', { name: 'Graph View', exact: true })
  await expect(graphBtn).toBeVisible()
  await graphBtn.click()
  await expect(graphBtn).toHaveAttribute('aria-current', 'true')

  const graphView = page.locator('.graph-view')
  await expect(graphView).toBeVisible()
  const stats = graphView.locator('.graph-hud-stats')
  await expect(stats).toContainText('3 notes')
  await expect(stats).toContainText('1 link')

  // Zoom In must persist and not snap back on rerender
  const zoomPct = graphView.locator('.graph-zoom-pct')
  const initialZoom = await zoomPct.textContent()
  await graphView.getByRole('button', { name: 'Zoom In', exact: true }).click()
  await expect(zoomPct).not.toHaveText(initialZoom ?? '')

  // Hidden note selection must not be targetable via Command Palette Move to Trash while Graph View is active
  await page.keyboard.press('Meta+KeyK')
  const palette = page.getByRole('dialog', { name: 'Command Palette' })
  await palette.getByRole('combobox').fill('Move to Trash')
  await expect(palette.getByRole('option', { name: /Move to Trash/ })).toHaveCount(0)
  await palette.getByRole('combobox').press('Escape')
  await palette.getByRole('combobox').press('Escape')

  // Turn off orphan notes: "Alone" disappears from the rendered graph
  await graphView.getByRole('checkbox', { name: 'Orphan notes' }).uncheck()
  await expect(stats).toContainText('2 notes')

  // Toggle unresolved links and tag nodes on
  const unresolved = graphView.getByRole('checkbox', { name: 'Unresolved links' })
  const tagNodes = graphView.getByRole('checkbox', { name: 'Tag nodes' })
  await unresolved.check()
  await tagNodes.check()
  await expect(unresolved).toBeChecked()
  await expect(tagNodes).toBeChecked()

  // Switch colour mode to Quiet
  const quiet = graphView.getByRole('button', { name: 'Quiet', exact: true })
  await quiet.click()
  await expect(quiet).toHaveAttribute('aria-pressed', 'true')

  // Filter using search syntax
  const filter = graphView.getByRole('textbox', { name: 'Filter graph' })
  await filter.fill('tag:research')
  await expect(stats).toContainText('1 note')
  await filter.fill('')
  await expect(stats).toContainText('2 notes')

  // Keyboard-only navigation from the sidebar into the graph note navigator opens a note
  await graphBtn.focus()
  await page.keyboard.press('Tab')
  const activeNoteBtn = graphView.locator('ul.graph-a11y-list button[tabindex="0"]')
  await expect(activeNoteBtn).toBeFocused()
  const chosenTitle = (await activeNoteBtn.textContent()) ?? ''
  await page.keyboard.press('Enter')
  await expect(graphView).toHaveCount(0)
  await expect(titleField(page)).toHaveValue(chosenTitle)
})

test('a window blur cancels a graph press before the pointer is released', async ({ page }) => {
  await openApp(page)
  await createNote(page, 'Window switch')
  await sidebar(page).getByRole('button', { name: 'Graph View', exact: true }).click()
  const graph = page.locator('.graph-view')
  await expect(graph.locator('.graph-hud-stats')).toContainText('1 note')
  // With the controls folded the lone dot is in the middle of the canvas.
  await graph.getByRole('button', { name: 'Controls', exact: true }).click()
  const canvas = graph.locator('canvas.graph-canvas')
  await canvas.hover()
  await expect(canvas).toHaveAttribute('data-pointing', 'note')
  await page.mouse.down()
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')))
  await page.mouse.up()
  await expect(canvas).toHaveAttribute('data-pointing', '')
  await canvas.click()
  await expect(graph).toHaveCount(0)
  await expect(titleField(page)).toHaveValue('Window switch')
})

test('semantic links appear in Global Graph View when a semantic model is available', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('devot.test.meanings', JSON.stringify({ car: ['automobile'] })),
  )
  await openApp(page)
  await createNote(page, 'Car service', 'Oil change in May')
  await createNote(page, 'Garage', 'The automobile needs new tyres')

  await sidebar(page).getByRole('button', { name: 'Graph View', exact: true }).click()
  const graphView = page.locator('.graph-view')
  const stats = graphView.locator('.graph-hud-stats')
  await expect(stats).toContainText('2 notes')
  await expect(stats).toContainText('1 semantic')

  await graphView.getByRole('checkbox', { name: 'Semantic links' }).uncheck()
  await expect(stats).not.toContainText('semantic')
})

test('Inspector Graph tab shows local neighborhood, navigates to connections, and expands to Global Graph View', async ({
  page,
}) => {
  await openApp(page)
  await changeEditorSettingsElsewhere(page, { outline: true })
  await createNote(page, 'Spoke', 'Leaf note')
  await createNote(page, 'Hub')
  await insertNoteLink(page, 'Spoke')

  const graphTab = page.getByRole('tab', { name: 'Graph', exact: true })
  await graphTab.click()
  await expect(graphTab).toHaveAttribute('aria-selected', 'true')

  const panel = page.getByRole('tabpanel', { name: 'Graph' })
  await expect(panel.locator('.local-graph-list-head')).toContainText('Connections')
  await expect(panel.locator('.local-graph-item', { hasText: 'Spoke' })).toBeVisible()

  // Expand opens Global Graph View focused on Hub
  await panel.getByRole('button', { name: 'Expand', exact: true }).click()
  await expect(page.locator('.graph-view')).toBeVisible()

  // Close Global Graph View by returning to All Notes, then click Spoke from direct connections
  await sidebar(page)
    .getByRole('button', { name: /^All Notes/ })
    .click()
  await expect(page.locator('.graph-view')).toHaveCount(0)
  await panel.locator('.local-graph-item', { hasText: 'Spoke' }).click()
  await expect(titleField(page)).toHaveValue('Spoke')
})

test('picking a live note from the Command Palette over Graph View opened from the Trash leaves the Trash', async ({
  page,
}) => {
  await openApp(page)
  await createNote(page, 'Gone', 'Trashed thought')
  await createNote(page, 'Kept', 'Live thought')
  await noteRows(page).filter({ hasText: 'Gone' }).click()
  await expect(titleField(page)).toHaveValue('Gone')
  await pickNoteMore(page, 'Move to Trash')
  const trashRow = sidebar(page).getByRole('button', { name: /^Trash \d+$/ })
  await expect(trashRow).toHaveText(/1$/)
  await trashRow.click()
  await expect(page.locator('.list .headline')).toHaveText('Trash')

  await sidebar(page).getByRole('button', { name: 'Graph View', exact: true }).click()
  await expect(page.locator('.graph-view')).toBeVisible()

  await page.keyboard.press('Meta+KeyK')
  const palette = page.getByRole('dialog', { name: 'Command Palette' })
  await palette.getByRole('combobox').fill('Kept')
  await palette.getByRole('option', { name: /Kept/ }).first().click()

  await expect(page.locator('.graph-view')).toHaveCount(0)
  await expect(page.locator('.list .headline')).not.toHaveText('Trash')
  await expect(titleField(page)).toHaveValue('Kept')
})
