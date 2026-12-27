import { expect, it, vi } from 'vitest'
import { dailyCalendarIndex, DAILY_TITLE_FORMATS, dailyTitle } from './dailyNotes'

// The desktop calendar needs only dates, even when a note will eventually use a template.
vi.mock('./templates', () => {
  throw new Error('Opening the calendar should not load the template service')
})

it('reuses weekday and month formatters across a six-week page without mixing locales or offsets', () => {
  const names = vi.spyOn(Intl, 'DateTimeFormat')
  try {
    const titles = Array.from({ length: 42 }, (_, i) =>
      dailyTitle('weekdayDayMonthYear', Date.UTC(2024, 1, 1 + i, 23), {
        locale: 'en-CA',
        offsetAt: () => 120,
      }),
    )
    expect(titles[0]).toBe('Friday 2 February 2024')
    expect(titles[41]).toBe('Thursday 14 March 2024')
    expect(names).toHaveBeenCalledTimes(2)
    const at = Date.UTC(2024, 1, 1, 23)
    expect(dailyTitle('weekdayDayMonthYear', at, { locale: 'fr-FR', offsetAt: () => 0 })).toBe(
      'jeudi 1 février 2024',
    )
    expect(dailyTitle('dayMonthYear', at, { offsetAt: () => 0 })).toBe('01 Feb 2024')
  } finally {
    names.mockRestore()
  }
})

it.each(DAILY_TITLE_FORMATS)(
  'locates exact neighboring %s entries in notebook order without rescanning',
  (format) => {
    const at = (year: number, month: number, day: number) =>
      new Date(year, month, day, 12).getTime()
    const before = at(2019, 11, 31)
    const leap = at(2024, 1, 29)
    const after = at(2026, 5, 1)
    let reads = 0
    const note = (id: string, title: string, bookId = 'journal') => ({
      id,
      bookId,
      get title() {
        reads++
        return title
      },
    })
    const titles = [before, leap, after].map((time) => dailyTitle(format, time))
    const notes = [
      note('next', titles[2]!),
      note('outside', dailyTitle(format, at(2024, 1, 28)), 'work'),
      note('today', titles[1]!),
      note('again', titles[1]!),
      note('older', titles[0]!),
      ...[
        '2023-02-29',
        '2024-00-31',
        '32 Jan 2024',
        'Friday 29 February 2024',
        '29 feb 2024',
        'Thursday 09 February 2024',
        '2024-03-01 extra',
        titles[0] + ' ',
      ].map((title, i) => note('skip' + i, title)),
    ]
    const index = dailyCalendarIndex(notes, 'journal', format)
    expect([...index.entries.keys()].sort()).toEqual([...titles].sort())
    expect(index.entries.get(titles[1]!)).toMatchObject({ count: 2, note: { id: 'today' } })
    expect(index.around(before)).toEqual({ previous: undefined, next: leap })
    expect(index.around(leap)).toEqual({ previous: before, next: after })
    expect(index.around(after)).toEqual({ previous: leap, next: undefined })
    expect(index.around(at(2024, 0, 1))).toEqual({ previous: before, next: leap })
    expect(index.around(at(2027, 0, 1))).toEqual({ previous: after, next: undefined })
    expect(reads).toBe(notes.length - 1)
  },
)

it('keeps the same calendar dates after a time zone change while browsing', () => {
  const zone = process.env['TZ']
  try {
    process.env['TZ'] = 'Pacific/Honolulu'
    const notes = ['2024-01-02', '2024-01-04', '2024-01-06'].map((title) => ({
      id: title,
      title,
      bookId: null,
    }))
    const index = dailyCalendarIndex(notes, null, 'iso')
    process.env['TZ'] = 'Pacific/Auckland'
    const noon = (day: number) => new Date(2024, 0, day, 12).getTime()
    expect(index.around(noon(4))).toEqual({ previous: noon(2), next: noon(6) })
  } finally {
    if (zone === undefined) delete process.env['TZ']
    else process.env['TZ'] = zone
  }
})

it.each(DAILY_TITLE_FORMATS)(
  'indexes every %s title in a leap year, including DST changes',
  (format) => {
    const times = Array.from({ length: 366 }, (_, i) => new Date(2024, 0, i + 1, 12).getTime())
    const notes = times.map((at, i) => ({
      id: String(i),
      title: dailyTitle(format, at),
      bookId: null,
    }))
    const index = dailyCalendarIndex(notes, null, format)
    expect(index.entries.size).toBe(times.length)
    times.forEach((at, i) => {
      expect(index.entries.get(notes[i]!.title)?.note.id).toBe(String(i))
      expect(index.around(at)).toEqual({ previous: times[i - 1], next: times[i + 1] })
    })
  },
)
