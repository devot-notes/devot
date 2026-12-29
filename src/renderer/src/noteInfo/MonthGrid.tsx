import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { format, t } from '../i18n'
import { Icon } from '../icons/Icon'
import { isImeKey } from '../ime'
import { addMonths, dayKeyMove, sameDay, type Day, type DayCell } from './calendar'

function weekdays(weekStart: number, locale: string) {
  const short = new Intl.DateTimeFormat(locale, { weekday: 'narrow' })
  const long = new Intl.DateTimeFormat(locale, { weekday: 'long' })
  // 4 January 1970 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(1970, 0, 4 + ((weekStart + i) % 7))
    return { short: short.format(date), long: long.format(date) }
  })
}

const dayKey = (d: Day) => `${d.year}-${d.month}-${d.day}`

type MarkedCell = DayCell & { mark?: string | undefined }

export function useMonthNavigation(initial: Day) {
  const [focusDay, setFocusDay] = useState(initial)
  const [slide, setSlide] = useState<'next' | 'previous'>()
  const move = (next: Day) => {
    const before = focusDay.year * 12 + focusDay.month
    const after = next.year * 12 + next.month
    if (after !== before) setSlide(after > before ? 'next' : 'previous')
    setFocusDay({ year: next.year, month: next.month, day: next.day })
  }
  return { focusDay, slide, move }
}

/** A single grid tab stop follows the arrow keys. The month buttons keep focus for repeated turns. */
export function MonthGrid(props: {
  locale: string
  weekStart: number
  cells: readonly MarkedCell[]
  navigation: ReturnType<typeof useMonthNavigation>
  today: Day
  todayText?: boolean
  onPick?: (day: Day) => void
  onActivate?: (() => void) | undefined
}) {
  const { locale, weekStart, cells, navigation, today } = props
  const { focusDay, slide } = navigation
  const id = useId()
  const grid = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(true)
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  })

  const move = (next: Day, pick: boolean) => {
    moveFocus.current = pick
    navigation.move(next)
    if (pick) props.onPick?.(next)
  }
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isImeKey(event.nativeEvent) || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Enter' && props.onActivate) {
      event.preventDefault()
      if (!event.repeat) props.onActivate()
      return
    }
    if (event.key === 't' || event.key === 'T') {
      event.preventDefault()
      return move(today, true)
    }
    const next = dayKeyMove(focusDay, event.key, weekStart, event.shiftKey)
    if (!next) return
    event.preventDefault()
    move(next, true)
  }
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: 'full' })
  const monthTitle = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
    new Date(focusDay.year, focusDay.month, 1),
  )
  const label = (cell: MarkedCell) => {
    const date = dayLabel.format(new Date(cell.year, cell.month, cell.day))
    return cell.mark ? format(cell.mark, { date }) : date
  }
  return (
    <>
      <div className="date-picker-head">
        <span id={`${id}-month`} className="date-picker-month" aria-live="polite">
          {monthTitle}
        </span>
        <button
          type="button"
          className="date-picker-nav"
          aria-label={t('noteInfo.previousMonth')}
          onClick={() => move(addMonths(focusDay, -1), false)}
        >
          <Icon name="nav.back" size="xs" />
        </button>
        <button
          type="button"
          className="date-picker-nav date-picker-today"
          aria-label={t('noteInfo.thisMonth')}
          onClick={() => move(today, true)}
        >
          {props.todayText ? t('noteInfo.thisMonth') : <span className="date-picker-dot" />}
        </button>
        <button
          type="button"
          className="date-picker-nav"
          aria-label={t('noteInfo.nextMonth')}
          onClick={() => move(addMonths(focusDay, 1), false)}
        >
          <Icon name="nav.forward" size="xs" />
        </button>
      </div>
      <div
        ref={grid}
        role="grid"
        className="date-picker-grid"
        aria-labelledby={`${id}-month`}
        onKeyDown={onGridKey}
      >
        <div role="row" className="date-picker-week">
          {weekdays(weekStart, locale).map((day) => (
            <span key={day.long} role="columnheader" aria-label={day.long}>
              {day.short}
            </span>
          ))}
        </div>
        <div
          key={`${focusDay.year}-${focusDay.month}`}
          className="date-picker-days"
          data-slide={slide}
          role="rowgroup"
        >
          {Array.from({ length: 6 }, (_, week) => (
            <div key={week} role="row" className="date-picker-row">
              {cells.slice(week * 7, week * 7 + 7).map((cell) => (
                <span
                  key={dayKey(cell)}
                  role="gridcell"
                  className="date-picker-day"
                  tabIndex={sameDay(cell, focusDay) ? 0 : -1}
                  aria-label={label(cell)}
                  data-marked={cell.mark ? true : undefined}
                  aria-selected={cell.selected}
                  aria-disabled={cell.disabled || undefined}
                  aria-current={cell.today ? 'date' : undefined}
                  data-outside={cell.outside || undefined}
                  data-today={cell.today || undefined}
                  onClick={() => move(cell, true)}
                >
                  <span className="date-picker-circle">{cell.day}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
