import { expect, it, vi } from 'vitest'
import { dailyTitle } from './dailyNotes'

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
