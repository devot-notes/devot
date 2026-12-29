import { MAX_TITLE_CHARS } from '../../src/core/noteLimits'
import { expect, test, openApp, reloadApp } from './fixtures'
import { failCoreCalls, slowCore } from './slowCore'

const savedNotes = () => localStorage.getItem('devot.test.notes') ?? ''

test('a note survives a reload', async ({ page }) => {
  await openApp(page)

  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Tracer bullet')
  const body = page.getByRole('textbox', { name: 'Note body' })
  await body.click()
  await page.keyboard.type('Hello from the editor')
  await expect(body).toContainText('Hello from the editor')

  await expect.poll(() => page.evaluate(savedNotes)).toContain('Hello from the editor')
  await expect.poll(() => page.evaluate(savedNotes)).toContain('Tracer bullet')

  await page.reload()
  await page.getByRole('option', { name: /Tracer bullet/ }).click()
  await expect(page.getByRole('textbox', { name: 'Note body' })).toContainText(
    'Hello from the editor',
  )
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Tracer bullet')
})

test('saves an in-app reminder on a blank task and clears it from the reminder after reload', async ({
  page,
}) => {
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Agenda')
  await page.getByRole('textbox', { name: 'Note body' }).click()
  const original = '- [ ]  \n- [ ] Leave this alone'
  await page.keyboard.insertText(original)
  const stored = () =>
    page.evaluate(() => {
      const notes = JSON.parse(localStorage.getItem('devot.test.notes') ?? '[]') as {
        title: string
        bodyMd: string
      }[]
      return notes.find((note) => note.title === 'Agenda')?.bodyMd
    })
  await expect.poll(stored).toBe(original)

  await page.keyboard.press('Meta+KeyK')
  const palette = page.getByRole('dialog', { name: 'Command Palette' })
  await palette.getByRole('combobox').fill('Show Tasks')
  await palette.getByRole('option', { name: /Show Tasks/ }).click()
  const tasks = page.getByRole('dialog', { name: 'Tasks' })
  const schedule = tasks.getByRole('button', { name: 'Schedule task · Untitled task' })
  await schedule.click()
  const day = await tasks.getByLabel('Due date').inputValue()
  const time = tasks.getByLabel('In-app reminder')
  await time.fill('00:00')
  await tasks.getByRole('button', { name: 'Save' }).click()
  await expect(schedule).toHaveAttribute('aria-expanded', 'false')
  await expect(tasks).toContainText('00:00')
  await expect.poll(stored).toBe(`- [ ] @due(${day}) @remind(00:00)  \n- [ ] Leave this alone`)

  await reloadApp(page)
  const notice = page
    .getByRole('status')
    .filter({ hasText: 'Task reminder · 00:00 · Untitled task' })
  await notice.getByRole('button', { name: 'Tasks' }).click()
  await schedule.click()
  await expect(time).toHaveValue('00:00')
  await tasks.getByRole('button', { name: 'Clear date' }).click()
  await expect(schedule).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(stored).toBe(original)
  await tasks.getByRole('button', { name: 'Close' }).click()
  await expect(notice).toHaveCount(0)
})

test('only a note just created takes the keyboard, not one reopened from the list', async ({
  page,
}) => {
  await openApp(page)
  const rows = page.getByRole('listbox', { name: 'Notes' }).getByRole('option')
  for (const title of ['First', 'Second']) {
    const before = await rows.count()
    await page.getByRole('button', { name: 'New Note', exact: true }).click()
    await expect(rows).toHaveCount(before + 1)
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('')
    await page.getByRole('textbox', { name: 'Title' }).fill(title)
  }
  await rows.filter({ has: page.locator('.row-title', { hasText: 'First' }) }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('First')
  await rows.filter({ has: page.locator('.row-title', { hasText: 'Second' }) }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Second')
  await expect(
    rows.filter({ has: page.locator('.row-title', { hasText: 'Second' }) }),
  ).toBeFocused()
})

test('a long title pasted in is cut to the limit, and the note keeps saving', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await expect(page.getByRole('listbox', { name: 'Notes' }).getByRole('option')).toHaveCount(1)
  const title = page.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('')
  await title.click()
  await page.keyboard.insertText('x'.repeat(1500))
  await expect(title).toHaveValue('x'.repeat(MAX_TITLE_CHARS))
  await page.getByRole('textbox', { name: 'Note body' }).click()
  await page.keyboard.insertText('typed after the paste')
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          JSON.parse(localStorage.getItem('devot.test.notes') ?? '[]') as {
            title: string
            bodyMd: string
          }[]
        ).map((n) => [n.title.length, n.bodyMd]),
      ),
    )
    .toEqual([[MAX_TITLE_CHARS, 'typed after the paste']])
})

test('Close Note empties the editor and clears the list selection; the note opens again', async ({
  page,
}) => {
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Closable')
  await page.getByRole('textbox', { name: 'Note body' }).click()
  await page.keyboard.type('Kept text')
  await page.keyboard.press('Meta+k')
  const palette = page.getByRole('dialog', { name: 'Command Palette' })
  await palette.getByRole('combobox').fill('Close Note')
  await expect(palette.locator('[role="option"][aria-selected="true"] .palette-label')).toHaveText(
    /^Close Note/,
  )
  await palette.getByRole('combobox').press('Enter')
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveCount(0)
  await expect(page.getByRole('option', { selected: true })).toHaveCount(0)
  await page.getByRole('option', { name: /Closable/ }).click()
  await expect(page.getByRole('textbox', { name: 'Note body' })).toContainText('Kept text')
})

test('a Duplicate or New Note the core refuses says why', async ({ page }) => {
  await slowCore(page, [])
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Plan')
  const rows = page.getByRole('listbox', { name: 'Notes' }).getByRole('option')
  const notice = page.getByRole('alert').filter({ hasText: 'The change could not be made' })

  await rows.first().click()
  await failCoreCalls(page, ['duplicate'])
  await page.keyboard.press('Meta+KeyD')
  await expect(notice).toBeVisible()
  await expect(rows).toHaveCount(1)
  await notice.getByRole('button', { name: 'Dismiss' }).click()

  await failCoreCalls(page, ['create'])
  // Mod is the Command key here, whatever the host: Ctrl+N is another key.
  await page.keyboard.press('Meta+n')
  await expect(notice).toBeVisible()
  await expect(rows).toHaveCount(1)
})

test('typing the core refuses says why instead of being lost silently (#531)', async ({ page }) => {
  await slowCore(page, [])
  await openApp(page)
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  const body = page.getByRole('textbox', { name: 'Note body' })
  await body.click()
  const notice = page.getByRole('alert').filter({ hasText: 'The change could not be made' })
  await failCoreCalls(page, ['applyUpdate'])
  await page.keyboard.type('Lost')
  await expect(notice).toBeVisible()
})
