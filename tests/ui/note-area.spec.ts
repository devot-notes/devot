import type { Page } from '@playwright/test'
import { seedNotes } from './renders'
import {
  pickBook,
  pickStatus,
  statusPicker,
  changeEditorSettingsElsewhere,
  expect,
  openNoteMore,
  openNotePinned,
  pickMenuItem,
  test,
  bookPicker,
  openApp,
} from './fixtures'

const toolbar = (page: Page) => page.locator('.editor-toolbar')
const titleField = (page: Page) => page.getByRole('textbox', { name: 'Title' })
const body = (page: Page) => page.getByRole('textbox', { name: 'Note body' })
const preview = (page: Page) => page.getByRole('article', { name: 'Preview' })

const textStart = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const g = window
      const range = g.document.createRange()
      range.selectNodeContents(el)
      const rect = range.getClientRects()[0]
      return { x: rect?.x ?? -1, y: rect?.y ?? -1 }
    })

async function openNote(page: Page, text = '') {
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await expect(titleField(page)).toHaveValue('')
  await titleField(page).fill('Plan')
  if (text) {
    await body(page).click()
    await page.keyboard.insertText(text)
  }
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test('the toolbar starts with focus mode, Back and Forward and ends with the view modes and More', async ({
  page,
}) => {
  await openNote(page)
  const names = await toolbar(page)
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')))
  expect(names).toEqual([
    'Focus Mode',
    'Back',
    'Forward',
    'Write Mode',
    'Edit',
    'Split',
    'Preview',
    'More',
  ])
  await expect(toolbar(page)).toHaveCSS('border-bottom-width', '0px')

  await expect(toolbar(page).getByRole('searchbox')).toHaveCount(0)
  const search = page.getByRole('region', { name: 'Notes' }).getByRole('searchbox')
  await expect(search).toBeVisible()
  await body(page).click()
  await page.keyboard.press('Meta+Shift+KeyF')
  await expect(search).toBeFocused()
})

test('the More menu holds the note actions that left the toolbar', async ({ page }) => {
  await openNote(page)
  const items = await openNoteMore(page)
  for (const label of ['Pin to Top', 'Revision History…', 'Move to Trash', 'Export as HTML…'])
    expect(items.some((line) => line === label || line.startsWith(`${label} `))).toBe(true)

  await pickMenuItem(page, 'Pin to Top')
  await expect.poll(() => openNotePinned(page)).toBe(true)
})

test('the notebook, status and tags share one compact line, worked by click and keyboard', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'New Notebook' }).click()
  await page.getByRole('textbox', { name: 'Notebook name' }).fill('Inbox')
  await page.getByRole('textbox', { name: 'Notebook name' }).press('Enter')
  await openNote(page)
  const meta = page.locator('.note-meta')
  await expect(meta.locator('.meta-divider')).toHaveCount(0)

  const book = bookPicker(page)
  await expect(meta.locator('.book-popup .popup-value')).toHaveText('Inbox')
  await expect(book).toHaveAccessibleName('Notebook: Inbox')
  await expect(meta.locator('.book-popup .popup-value')).toHaveCSS('font-weight', '700')
  await book.focus()
  await expect(book).toBeFocused()
  await pickBook(page, 'No Notebook')
  await expect(meta.locator('.book-popup .popup-value')).toHaveText('No Notebook')
  await expect(book).toHaveAccessibleName('Notebook: No Notebook')
  await expect(book).toBeFocused()

  await expect(meta.locator('.status-none .popup-value')).toHaveText('Status')
  await pickStatus(page, 'Active')
  await expect(meta.locator('.status-active .popup-value')).toHaveText('Active')
  await expect(statusPicker(page)).toHaveAccessibleName('Status: Active')

  const add = page.getByRole('combobox', { name: 'Add Tag' })
  await expect(add).toHaveAttribute('placeholder', 'Add Tag')
  await expect(add).toHaveCSS('border-top-width', '0px')
  await expect(meta.locator('.tag-field-short')).toHaveText('+ Tag')
  await add.fill('work')
  await add.press('Enter')
  const chip = meta.locator('.chip', { hasText: 'work' })
  await expect(chip).toHaveCSS('border-top-width', '0px')
  await expect(chip).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await add.press('Backspace')
  await expect(chip).toHaveAttribute('data-selected', 'true')
  const status = meta.getByRole('group', { name: 'Tags' }).getByRole('status')
  await expect(status).toHaveText('Tag work selected. Press Backspace to remove it.')
  // Leaving the chip clears the message, so choosing it again is a change the
  // live region speaks.
  await add.press('ArrowRight')
  await expect(chip).not.toHaveAttribute('data-selected', 'true')
  await expect(status).toHaveText('')
  await add.press('ArrowLeft')
  await expect(chip).toHaveAttribute('data-selected', 'true')
  await expect(status).toHaveText('Tag work selected. Press Backspace to remove it.')
  await add.press('Backspace')
  await expect(chip).toHaveCount(0)
  await expect(status).toHaveText('Tag work removed.')

  await expect(page.locator('.title')).toHaveCSS('font-size', '28px')
  const toolbarBox = await toolbar(page).boundingBox()
  const titleBox = await page.locator('.title').boundingBox()
  if (!toolbarBox || !titleBox) throw new Error('no title')
  expect(Math.abs(titleBox.y - (toolbarBox.y + toolbarBox.height))).toBeLessThan(2)

  const left = async (selector: string) => (await page.locator(selector).boundingBox())?.x ?? -1
  const titleX = await left('.title')
  expect(Math.abs((await left('.note-meta')) - titleX)).toBeLessThan(2)
  // Without line numbers (with them, the text starts after their gutter).
  await changeEditorSettingsElsewhere(page, { lineNumbers: false })
  await expect(page.locator('.cm-lineNumbers')).toHaveCount(0)
  await body(page).click()
  await page.keyboard.insertText('Body')
  const lineText = await textStart(page, '.cm-line')
  expect(Math.abs(lineText.x - titleX)).toBeLessThan(2)
})

test('the notebook pop-up takes the notebook the query picks, not the row that moved into its place', async ({
  page,
}) => {
  for (const name of ['Wander', 'Work', 'Workshop']) {
    await page.getByRole('button', { name: 'New Notebook' }).click()
    await page.getByRole('textbox', { name: 'Notebook name' }).fill(name)
    await page.getByRole('textbox', { name: 'Notebook name' }).press('Enter')
  }
  await openNote(page)
  await bookPicker(page).click()
  // The notebooks that start with it stay, in that order; No Notebook drops
  // out, so every row after it moves up one.
  await page.getByRole('combobox', { name: 'Search notebooks…' }).fill('w')
  const list = page.getByRole('listbox', { name: 'Notebook' })
  await expect(list.getByRole('option', { name: 'Wander' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.keyboard.press('Enter')
  await expect(bookPicker(page)).toHaveAccessibleName('Notebook: Wander')
})

for (const scheme of ['light', 'dark'] as const) {
  test(`the Markdown source is highlighted (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await openNote(
      page,
      '### Free Mode\n\nPress <kbd>Cmd</kbd> to _go_ with `x` and [a](https://example.com)\n\n- item\n',
    )
    const colourOf = (text: string) =>
      page
        .locator('.cm-content span')
        .filter({ hasText: new RegExp(`^${text.replace(/[*()[\]]/g, '\\$&')}$`) })
        .first()
        .evaluate((el) => window.getComputedStyle(el).color)
    const text = await body(page).evaluate((el) => window.getComputedStyle(el).color)
    const mark = await colourOf('###')
    const heading = await colourOf(' Free Mode')
    expect(mark).not.toBe(heading)
    // Inline code keeps the text colour (its box sets it apart).
    for (const colour of [mark, heading, await colourOf('kbd')]) expect(colour).not.toBe(text)
    await expect(
      page.locator('.cm-content span', { hasText: /^https:\/\/example\.com$/ }),
    ).toHaveCSS('text-decoration-line', 'underline')
  })
}

test('split mode gives the editor and the preview half each, with no rule and each pane keeping its own reading width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 900 })
  await openNote(page, 'text')
  await changeEditorSettingsElsewhere(page, { lineWrapping: 'all', readingWidth: 'moderate' })
  const content = page.locator('.cm-content')
  await expect(content).toHaveCSS('max-width', '772px')
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Split' })
    .click()
  await expect(preview(page)).toHaveCSS('border-left-width', '0px')
  await expect(content).toHaveCSS('max-width', '772px')
  const editorBox = await page.locator('.editor').boundingBox()
  const previewBox = await preview(page).boundingBox()
  if (!editorBox || !previewBox) throw new Error('no panes')
  expect(Math.abs(editorBox.width - previewBox.width)).toBeLessThan(2)
  const gutter = await page.evaluate(() => {
    const d = window.document
    const style = (el: Element | null) => getComputedStyle(el!)
    return (
      parseFloat(style(d.querySelector('.editor'))['paddingRight'] ?? '0') +
      parseFloat(style(d.querySelector('.preview'))['paddingLeft'] ?? '0')
    )
  })
  expect(gutter).toBeLessThanOrEqual(32)
})

test('a code block in the preview is headed by its language mark and title', async ({ page }) => {
  await openNote(
    page,
    [
      '```ts title="app.ts"',
      'const a = 1',
      '```',
      '',
      '```python',
      'print(1)',
      '```',
      '',
      '```nolang',
      'x',
      '```',
      '',
      '```',
      'plain',
      '```',
    ].join('\n'),
  )
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Split' })
    .click()
  const heads = preview(page).locator('.code-header')
  await expect(heads).toHaveCount(3)
  await expect(heads.nth(0).locator('.code-title')).toHaveText('app.ts')
  await expect(heads.nth(0).locator('svg.code-lang-icon')).toHaveCount(1)
  await expect(heads.nth(1).locator('.code-lang')).toHaveText('Python')
  await expect(heads.nth(2).locator('.code-lang')).toHaveText('nolang')
  await expect(heads.nth(2).locator('.code-lang-icon-generic')).toHaveCount(1)
  const head = await heads.nth(0).boundingBox()
  const code = (await textStart(page, '.preview pre > code')).y
  expect(code).toBeGreaterThanOrEqual((head?.y ?? 0) + (head?.height ?? 0) - 1)

  await body(page).click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.insertText('```rust:main.rs')
  await expect(heads.nth(0).locator('.code-title')).toHaveText('main.rs')
})

test('a new note made in Preview opens in Edit, ready for typing', async ({ page }) => {
  await openNote(page, 'first')
  const modes = page.getByRole('group', { name: 'View mode' })
  await modes.getByRole('button', { name: 'Preview' }).click()
  await expect(body(page)).toBeHidden()
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await expect(modes.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true')
  await expect(body(page)).toBeVisible()
})

test('the title field waits while another note opens, so typing never lands on the note left (#250)', async ({
  page,
}) => {
  await seedNotes(page, 3)
  const rows = page.getByRole('listbox', { name: 'Notes' }).getByRole('option')
  const row = (title: string) =>
    rows.filter({ has: page.locator('.row-title', { hasText: new RegExp(`^${title}$`) }) })
  await row('Note 1').click()
  await expect(titleField(page)).toHaveValue('Note 1')

  const readOnlyAtClick = await page.evaluate(async () => {
    const target = Array.from(document.querySelectorAll('[role=option] .row-title')).find(
      (el) => el.textContent === 'Note 2',
    )
    target?.closest('[role=option]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    // React commits the click's state in a microtask; the open itself waits on the core.
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    const field = document.querySelector<HTMLTextAreaElement>('textarea.title')
    return field?.readOnly
  })
  expect(readOnlyAtClick).toBe(true)
  await titleField(page).fill('Food')
  await expect(titleField(page)).toHaveValue('Food')
  await expect(row('Food')).toHaveCount(1)
  await expect(row('Note 1')).toHaveCount(1)
  await expect(row('Note 2')).toHaveCount(0)
})

test('Preview aligns the note with one reading column and expands only the chosen table', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const note = [
    'An ordinary paragraph that sits inside the centred reading column.',
    '',
    '---',
    '',
    '> [!NOTE]',
    '> An alert that follows the reading column.',
    '',
    '| Key | Value |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '| Method | Path | Handler | Authentication | Rate Limit | Response Format | Description |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    '| GET | /api/v2/workspaces/{id}/notes/search | handleWorkspaceNoteSearch | Bearer JWT + Workspace Scope | 120 req/min | application/json | Full-text search across notes and properties |',
    '',
    '```ts:example.ts',
    'export function greet(name: string): string { return `Hello, ${name}` }',
    '```',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[Capture notes] --> B[Review changes] --> C[Organize the library] --> D[Publish] --> E[Archive]',
    '```',
  ].join('\n')
  await openNote(page, note)
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Preview' })
    .click()
  const p = preview(page).locator('p').first()
  const alert = preview(page).locator('.alert').first()
  const narrowTable = preview(page).locator('table').nth(0)
  const wideTable = preview(page).locator('table').nth(1)
  const codeBlock = preview(page).locator('.code-block').first()
  await expect(codeBlock).toBeVisible()
  await expect(wideTable).toHaveAttribute('data-wide-table', 'true')

  const boxes = await Promise.all([
    p.boundingBox(),
    alert.boundingBox(),
    narrowTable.boundingBox(),
    wideTable.boundingBox(),
    codeBlock.boundingBox(),
  ])
  const [pBox, alertBox, narrowBox, wideBox, codeBox] = boxes
  if (!pBox || !alertBox || !narrowBox || !wideBox || !codeBox) throw new Error('missing boxes')

  expect(Math.abs(pBox.width - 760)).toBeLessThan(2)
  expect(Math.abs(alertBox.width - 760)).toBeLessThan(2)
  expect(Math.abs(alertBox.x - pBox.x)).toBeLessThan(2)
  // Narrow table stays content-width and left-aligned with prose.
  expect(narrowBox.width).toBeLessThan(400)
  expect(Math.abs(narrowBox.x - pBox.x)).toBeLessThan(2)
  const diagram = preview(page).locator('.island-mermaid')
  await diagram.scrollIntoViewIfNeeded()
  for (const item of [
    titleField(page),
    page.locator('.note-meta'),
    preview(page).locator('hr'),
    diagram,
  ]) {
    const box = (await item.boundingBox())!
    expect(Math.abs(box.x - pBox.x)).toBeLessThan(2)
    expect(Math.abs(box.width - pBox.width)).toBeLessThan(2)
  }
  for (const box of [wideBox, codeBox]) {
    expect(Math.abs(box.x - pBox.x)).toBeLessThan(2)
    expect(Math.abs(box.width - pBox.width)).toBeLessThan(2)
  }
  const expand = wideTable.getByRole('button', { name: 'Expand Table' })
  await expect(narrowTable.getByRole('button')).toHaveCount(0)
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expand.focus()
  await page.keyboard.press('Enter')
  const restore = wideTable.getByRole('button', { name: 'Restore Table Width' })
  await expect(restore).toHaveAttribute('aria-expanded', 'true')
  const expanded = (await wideTable.boundingBox())!
  expect(Math.abs(expanded.width - 1100)).toBeLessThan(2)
  expect(Math.abs(expanded.x + expanded.width / 2 - (pBox.x + pBox.width / 2))).toBeLessThan(2)
  expect((await codeBlock.boundingBox())!.width).toBeCloseTo(760, 0)
  await page.keyboard.press('Space')
  await expect(expand).toBeFocused()
  await expect(diagram.locator('svg')).toBeVisible()
  expect((await wideTable.boundingBox())!.width).toBeCloseTo(760, 0)

  // Switching to Edit keeps the text column at the same horizontal position.
  await page.getByRole('group', { name: 'View mode' }).getByRole('button', { name: 'Edit' }).click()
  const lineBox = await page.locator('.cm-line').first().boundingBox()
  if (!lineBox) throw new Error('missing editor line')
  // .cm-line has 8px horizontal padding inside the 776px .cm-content box, so text starts at lineBox.x + 8.
  expect(Math.abs(lineBox.x + 8 - pBox.x)).toBeLessThan(3)
})

test('Preview protects short labels and wraps paths before scrolling a table on narrow panes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  const label = '\u914d\u7f6e\u7ba1\u7406'
  const description = '\u8bfb\u53d6\u8bbe\u7f6e\u5e76\u4fdd\u5b58\u66f4\u6539\u3002'.repeat(3)
  const path = 'src/renderer/src/preview/' + 'noteRevision'.repeat(8) + '.ts'
  await openNote(
    page,
    [
      'A short reading guide.',
      '',
      '| \u6a21\u5757 | \u8bf4\u660e | \u5b9e\u73b0\u8def\u5f84 |',
      '| --- | --- | --- |',
      `| ${label} | ${description} | \`${path}\` |`,
      '',
      '| QuarterlyForecast | YearlyForecast | OutstandingInvoices | ExchangeRate | ProjectedRevenue |',
      '| --- | --- | --- | --- | --- |',
      '| One | Two | Three | Four | Five |',
    ].join('\n'),
  )
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Preview' })
    .click()
  const table = preview(page).locator('table').first()
  const long = preview(page).locator('table').last()
  const wraps = (el: Element) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return new Set(Array.from(range.getClientRects(), (r) => Math.round(r.y))).size
  }
  const cell = table.getByRole('cell', { name: label })
  await expect(cell).toBeVisible()
  for (const width of [1920, 800]) {
    await page.setViewportSize({ width, height: 900 })
    const column = (await preview(page).locator('p').first().boundingBox())!
    const bounds = (await table.boundingBox())!
    expect(Math.abs(column.x - bounds.x)).toBeLessThan(2)
    expect(Math.abs(column.width - bounds.width)).toBeLessThan(2)
    expect(await cell.evaluate(wraps)).toBe(1)
    await expect(table.locator('code')).toHaveText(path)
    expect(await table.locator('code').evaluate(wraps)).toBeGreaterThan(1)
    expect(await preview(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    if (width === 1920) {
      expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    }
  }
  await expect(long.getByRole('button')).toHaveCount(0)
  expect(
    await long.evaluate((el) => {
      el.scrollLeft = el.scrollWidth
      return el.scrollLeft
    }),
  ).toBeGreaterThan(0)
})

test('reading width follows the global setting and a per-note front matter override', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await openNote(page, '---\nwidth: full\n---\n\nFull-width note paragraph.')
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Preview' })
    .click()
  const content = page.locator('main.content')
  await expect(content).toHaveAttribute('data-reading-width', 'full')
  const fullBox = await preview(page).locator('p').first().boundingBox()
  if (!fullBox) throw new Error('missing full paragraph')
  expect(fullBox.width).toBeGreaterThan(1100)

  // Note Info can switch the per-note override to Wide and back to Default.
  await page.locator('.note-summary').click()
  const widthSelect = page.getByRole('combobox', { name: 'Reading Width' })
  await expect(widthSelect).toHaveValue('full')
  await widthSelect.selectOption('wide')
  await expect(content).toHaveAttribute('data-reading-width', 'wide')
  await expect
    .poll(async () => (await preview(page).locator('p').first().boundingBox())?.width ?? 0)
    .toBeCloseTo(960, 0)

  await widthSelect.selectOption('')
  await expect(content).toHaveAttribute('data-reading-width', 'moderate')
  await changeEditorSettingsElsewhere(page, { readingWidth: 'wide' })
  await expect(content).toHaveAttribute('data-reading-width', 'wide')
})

test('Note Info can set a reading width on a plain note without front matter, and Full width stays wide in Focus Mode', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await openNote(page, 'Plain note without front matter.')
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Preview' })
    .click()
  const content = page.locator('main.content')
  await expect(content).toHaveAttribute('data-reading-width', 'moderate')

  await page.locator('.note-summary').click()
  const widthSelect = page.getByRole('combobox', { name: 'Reading Width' })
  await expect(widthSelect).toHaveValue('')
  await widthSelect.selectOption('full')
  await expect(content).toHaveAttribute('data-reading-width', 'full')

  await page.getByRole('button', { name: 'Focus Mode' }).click()
  await expect(page.locator('.window')).toHaveAttribute('data-focus', 'true')
  const fullBox = await preview(page).locator('p').first().boundingBox()
  if (!fullBox) throw new Error('missing focused paragraph')
  expect(fullBox.width).toBeGreaterThan(1100)
})
