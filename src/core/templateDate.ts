// Kept separate so the calendar can format titles without importing the template service.
import { systemOffset, type OffsetAt } from './activity'

export interface TemplateClock {
  now: number
  offsetAt?: OffsetAt | undefined
  locale?: string | undefined
  uuid?: string | undefined
}

// A full calendar page uses the same month and weekday formats 42 times. Keep at most
// four formatters for the current locale. A date's own offset is applied before formatting.
const names = new Map<string, Intl.DateTimeFormat>()
let namesLocale: string | undefined

function wallName(wall: Date, locale: string, part: 'month' | 'weekday', style: 'long' | 'short') {
  if (namesLocale !== locale) {
    names.clear()
    namesLocale = locale
  }
  const key = part + style
  let formatter = names.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { [part]: style, timeZone: 'UTC' })
    names.set(key, formatter)
  }
  return formatter.format(wall)
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

const TOKEN = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a|Z/g

/** Tokens: YYYY YY, MMMM MMM MM M (name, short name, two digits, number), DD D, dddd ddd, HH H (0-23), hh h (1-12), mm m, ss s, A a (AM/PM, am/pm), Z (+08:00). Text in brackets is kept without the brackets; every other character as written. */
export function formatDate(
  at: number,
  pattern: string,
  options: Pick<TemplateClock, 'offsetAt' | 'locale'> = {},
): string {
  const offset = (options.offsetAt ?? systemOffset)(at)
  const wall = new Date(at + offset * 60_000)
  const locale = options.locale ?? 'en-US'
  const year = wall.getUTCFullYear()
  const hour = wall.getUTCHours()
  const twelve = hour % 12 || 12
  const sign = offset < 0 ? '-' : '+'
  const values: Record<string, () => string> = {
    YYYY: () => pad(year, 4),
    YY: () => pad(year % 100),
    MMMM: () => wallName(wall, locale, 'month', 'long'),
    MMM: () => wallName(wall, locale, 'month', 'short'),
    MM: () => pad(wall.getUTCMonth() + 1),
    M: () => String(wall.getUTCMonth() + 1),
    DD: () => pad(wall.getUTCDate()),
    D: () => String(wall.getUTCDate()),
    dddd: () => wallName(wall, locale, 'weekday', 'long'),
    ddd: () => wallName(wall, locale, 'weekday', 'short'),
    HH: () => pad(hour),
    H: () => String(hour),
    hh: () => pad(twelve),
    h: () => String(twelve),
    mm: () => pad(wall.getUTCMinutes()),
    m: () => String(wall.getUTCMinutes()),
    ss: () => pad(wall.getUTCSeconds()),
    s: () => String(wall.getUTCSeconds()),
    A: () => (hour < 12 ? 'AM' : 'PM'),
    a: () => (hour < 12 ? 'am' : 'pm'),
    Z: () => `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`,
  }
  return pattern.replace(TOKEN, (token, literal: string | undefined) =>
    literal !== undefined ? literal : (values[token]?.() ?? token),
  )
}
