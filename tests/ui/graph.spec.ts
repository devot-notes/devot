import type { Page } from '@playwright/test'
import { changeEditorSettingsElsewhere, expect, test, openApp } from './fixtures'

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
  await expect(popup(page).getByRole('option', { name: targetTitle, exact: true })).toBeVisible()
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await expect(popup(page)).toBeHidden()
}

test('permanent Graph View opens from the sidebar, filters notes, switches palettes, and opens a note', async ({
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

  // Open a note via the accessible graph list and leave Graph View
  const betaNode = graphView.locator('ul.visually-hidden button', { hasText: 'Beta' })
  await betaNode.focus()
  await page.keyboard.press('Enter')
  await expect(graphView).toHaveCount(0)
  await expect(titleField(page)).toHaveValue('Beta')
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
