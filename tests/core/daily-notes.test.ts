// Today's note (issue #478) on real SQLite: found by title in the daily notebook, else made from the daily template with its
// variables filled, so running it twice in a day gives the same note; a notebook or template that is gone counts as none.
import { describe, expect, it, vi } from 'vitest'
import {
  createTemplateService,
  dailyTitle,
  dailyNotebookId,
  dailyEntries,
  DAILY_TITLE_FORMATS,
  findTodaysNote,
  openTodaysNote,
  type DailyNotesSettings,
} from '../../src/core'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

// 2026-11-02 10:00 UTC, a Monday; the clock's zone is UTC so the day is the same everywhere.
const AT = Date.UTC(2026, 10, 2, 10)
const UTC = { offsetAt: () => 0, locale: 'en-US' }

function world() {
  const storage = tempSqliteAdapter('devot-daily-')
  const { clock, newId, notes, books, tags } = coreServices(storage)
  const templates = createTemplateService({ storage, notes, books, tags, clock, newId })
  const today = (settings: Partial<DailyNotesSettings>, at = AT, create = true) =>
    openTodaysNote({
      notes,
      templates,
      books,
      settings: { dailyNotebook: null, dailyTemplate: null, dailyTitleFormat: 'iso', ...settings },
      at,
      clock: UTC,
      create,
    })
  return { storage, notes, books, templates, today }
}

describe("the day's title", () => {
  it('comes in the three formats offered, in the given zone', () => {
    expect(DAILY_TITLE_FORMATS.map((f) => dailyTitle(f, AT, UTC))).toEqual([
      '2026-11-02',
      '02 Nov 2026',
      'Monday 2 November 2026',
    ])
    // Just before midnight east of UTC is already the next day there.
    expect(dailyTitle('iso', Date.UTC(2026, 10, 2, 23), { offsetAt: () => 120 })).toBe('2026-11-03')
  })

  it('marks only requested titles in a single pass and keeps the same first match as opening', () => {
    let reads = 0
    const notes = [
      { id: '1', title: '2026-11-02', bookId: 'other' },
      { id: '2', title: '2026-11-02', bookId: 'journal' },
      { id: '3', title: '2026-11-02', bookId: 'journal' },
      { id: '4', title: '2026-11-03 extra', bookId: 'journal' },
      { id: '5', title: '2026-11-04', bookId: 'journal' },
      { id: '6', title: 'Cafe\u0301', bookId: 'journal' },
      ...Array.from({ length: 1000 }, (_, i) => ({
        id: 'outside-' + i,
        bookId: 'journal',
        get title() {
          reads++
          return 'outside' + i
        },
      })),
    ]
    const titles = ['2026-11-02', '2026-11-03', 'Caf\u00e9']
    const book = dailyNotebookId('journal', [{ id: 'journal' }])
    const found = dailyEntries(notes, book, titles)
    expect(reads).toBe(1000)
    expect(found.size).toBe(2)
    expect(found.get(titles[0]!)).toEqual({ note: notes[1], count: 2 })
    expect(found.get(titles[2]!)?.note.id).toBe('6')
    const missing = dailyNotebookId('journal', [])
    expect(missing).toBeNull()
    for (const id of [book, missing]) {
      const entries = dailyEntries(notes, id, titles)
      for (const title of titles) {
        expect(entries.get(title)?.note).toBe(findTodaysNote(notes, title, id))
      }
    }
    expect(dailyEntries(notes, missing, titles).get(titles[0]!)?.count).toBe(3)
  })

  it('finds the note by exact title, in the daily notebook when one is set', () => {
    const notes = [
      { id: '1', title: '2026-11-02', bookId: 'a' },
      { id: '2', title: '2026-11-02', bookId: 'b' },
      { id: '3', title: '2026-11-02 extra', bookId: 'b' },
    ]
    expect(findTodaysNote(notes, '2026-11-02', 'b')?.id).toBe('2')
    expect(findTodaysNote(notes, '2026-11-02', null)?.id).toBe('1')
    expect(findTodaysNote(notes, '2026-11-02', 'c')).toBeUndefined()
    expect(findTodaysNote(notes, '2026-11-03', null)).toBeUndefined()
  })
})

describe("opening today's note", () => {
  it('makes it once, in the daily notebook, and finds it the next time', async () => {
    const { notes, books, today } = world()
    const journal = await books.create('Journal', null)
    const first = await today({ dailyNotebook: journal })
    expect(first).toEqual({ id: expect.any(String), created: true, bookId: journal })
    const again = await today({ dailyNotebook: journal })
    expect(again).toEqual({ id: first.id, created: false, bookId: journal })
    expect(await notes.read(first.id)).toMatchObject({ title: '2026-11-02', bookId: journal })
    // A note of that title elsewhere is not the one.
    await notes.create('2026-11-02', null)
    expect((await today({ dailyNotebook: journal })).id).toBe(first.id)
    // Another day is another note.
    const tomorrow = await today({ dailyNotebook: journal }, AT + 24 * 60 * 60_000)
    expect(tomorrow.created).toBe(true)
    expect((await notes.read(tomorrow.id)).title).toBe('2026-11-03')
  })

  it('fills the daily template, keeps the daily title and notebook, and goes without a template that is gone', async () => {
    const { notes, books, templates, today } = world()
    const journal = await books.create('Journal', null)
    const elsewhere = await books.create('Elsewhere', null)
    const template = await templates.create('Day {{date}}')
    await notes.setBody(
      template,
      `---\nnotebook: Elsewhere\n---\n# {{date:dddd}}\n\n## Log\n\n## Notes\n`,
    )
    await notes.flush()
    const made = await today({
      dailyNotebook: journal,
      dailyTemplate: template,
      dailyTitleFormat: 'weekdayDayMonthYear',
    })
    expect(made.created).toBe(true)
    const note = await notes.read(made.id)
    expect(note.title).toBe('Monday 2 November 2026')
    expect(note.bookId).toBe(journal)
    expect(note.bodyMd).toBe('# Monday\n\n## Log\n\n## Notes\n')
    expect((await books.list()).some((b) => b.id === elsewhere)).toBe(true)
    expect(
      (
        await today({
          dailyNotebook: journal,
          dailyTemplate: template,
          dailyTitleFormat: 'weekdayDayMonthYear',
        })
      ).id,
    ).toBe(made.id)

    await notes.trash(template)
    const plain = await today({ dailyNotebook: journal, dailyTemplate: template })
    expect(plain.created).toBe(true)
    expect(await notes.read(plain.id)).toMatchObject({ title: '2026-11-02', bodyMd: '' })
  })

  it.each([false, true])(
    'creates a templated day in its final destination on the first write (journal: %s)',
    async (journal) => {
      const { notes, books, templates, storage, today } = world()
      const dailyNotebook = journal ? await books.create('Journal', null) : null
      await books.create('Other', null)
      const dailyTemplate = await templates.create('Prompt')
      await notes.setBody(
        dailyTemplate,
        '---\ntitle: Other title\nnotebook: Other\nstatus: active\ntags: [daily]\n---\n# {{title}}\n{{date}} at {{time}}',
      )
      await notes.flush()
      const create = vi.spyOn(notes, 'create')
      const list = vi.spyOn(storage, 'listNotes')
      const retitle = vi.spyOn(notes, 'setTitle')
      const move = vi.spyOn(notes, 'setBook')
      const settings = { dailyTemplate, dailyNotebook, dailyTitleFormat: 'dayMonthYear' as const }
      const made = await today(settings)
      expect(create).toHaveBeenCalledExactlyOnceWith('02 Nov 2026', dailyNotebook)
      expect(list).toHaveBeenCalledOnce()
      expect(retitle).not.toHaveBeenCalled()
      expect(move).not.toHaveBeenCalled()
      expect(await storage.getNote(made.id)).toMatchObject({
        bookId: dailyNotebook,
        title: '02 Nov 2026',
        bodyMd: '# 02 Nov 2026\n2026-11-02 at 10:00',
        status: 'active',
      })
      expect((await storage.getSummaries([made.id]))[0]?.tagIds).toHaveLength(1)
      expect(await today(settings)).toEqual({ ...made, created: false })
      expect(create).toHaveBeenCalledOnce()
      expect(list).toHaveBeenCalledTimes(2)
    },
  )

  it('uses a single library listing when the configured template has vanished', async () => {
    const { templates, notes, storage, today } = world()
    const dailyTemplate = await templates.create('Gone')
    await notes.trash(dailyTemplate)
    const list = vi.spyOn(storage, 'listNotes')
    const made = await today({ dailyTemplate })
    expect(list).toHaveBeenCalledOnce()
    expect(await notes.read(made.id)).toMatchObject({ title: '2026-11-02', bodyMd: '' })
  })

  it('fills a calendar entry from the selected date, including the offset on that date', async () => {
    const { notes, books, templates } = world()
    const dailyTemplate = await templates.create('Journal')
    await notes.setBody(dailyTemplate, '{{date}} {{time}} {{time:Z}}')
    const settings = { dailyTemplate, dailyNotebook: null, dailyTitleFormat: 'iso' } as const
    const spring = Date.UTC(2024, 2, 10, 7)
    const clock = { offsetAt: (at: number) => (at < spring ? -300 : -240) }
    const open = (at: number) => openTodaysNote({ notes, books, templates, settings, clock, at })
    const before = await open(Date.UTC(2024, 2, 10, 4, 30))
    const after = await open(Date.UTC(2024, 2, 11, 3, 30))
    expect(await notes.read(before.id)).toMatchObject({
      title: '2024-03-09',
      bodyMd: '2024-03-09 23:30 -05:00',
    })
    expect(await notes.read(after.id)).toMatchObject({
      title: '2024-03-10',
      bodyMd: '2024-03-10 23:30 -04:00',
    })
    await notes.trash(after.id)
    await expect(
      openTodaysNote({
        notes,
        books,
        templates,
        settings,
        clock,
        at: Date.UTC(2024, 2, 11, 3, 30),
        create: false,
      }),
    ).rejects.toThrow('E_LICENCE_REQUIRED')
    expect(await notes.list()).toHaveLength(1)
  })

  it('makes one note when it is opened twice at once', async () => {
    const { notes, today } = world()
    const [a, b] = await Promise.all([today({}), today({})])
    expect(b.id).toBe(a.id)
    expect([a.created, b.created].sort()).toEqual([false, true])
    expect((await notes.list()).length).toBe(1)
  })

  it('only finds the note while notes may not be changed', async () => {
    const { notes, today } = world()
    await expect(today({}, AT, false)).rejects.toThrow('E_LICENCE_REQUIRED')
    expect(await notes.list()).toEqual([])
    const made = await today({})
    expect(await today({}, AT, false)).toEqual({ ...made, created: false })
  })

  it('finds a note retitled to the day a moment ago, before its title is saved', async () => {
    const { notes, today } = world()
    const id = await notes.create('', null)
    await notes.setTitle(id, '2026-11-02')
    expect(await today({})).toEqual({ id, created: false, bookId: null })
  })

  it('files the note in no notebook when the daily notebook is gone or unset', async () => {
    const { notes, today } = world()
    const made = await today({ dailyNotebook: '01890a5d-ac96-774b-bcce-b302099a8057' })
    expect(made.bookId).toBeNull()
    expect((await notes.read(made.id)).bookId).toBeNull()
    expect((await today({})).id).toBe(made.id)
  })
})
