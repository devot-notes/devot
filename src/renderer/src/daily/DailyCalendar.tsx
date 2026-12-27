import { useId, useMemo } from 'react'
import type { BookRecord, DailyNotesSettings, NoteSummary } from '../../../core'
import { dailyEntries, dailyNotebookId, dailyTitle } from '../../../core/dailyNotes'
import { useEditorSettings } from '../editorSettings'
import { formatNumber } from '../format'
import { currentLocale, format, t } from '../i18n'
import { Icon } from '../icons/Icon'
import { useModalDialog } from '../modalDialog'
import {
  dayOf,
  monthGrid,
  pendingAt,
  pendingOf,
  sameDay,
  weekStartOf,
  type Day,
} from '../noteInfo/calendar'
import { MonthGrid, useMonthNavigation } from '../noteInfo/MonthGrid'
import { useNow } from '../useNow'
import './dailyCalendar.css'

export interface DailyChoice {
  at: number
  settings: DailyNotesSettings
  /** Only the explicitly labelled Create button may request a write. */
  create: boolean
}

const noon = (day: Day) => new Date(day.year, day.month, day.day, 12).getTime()

/** Browsing works from live summaries, including dates outside the active filter or workspace. */
export function DailyCalendar(props: {
  notes: readonly Pick<NoteSummary, 'id' | 'bookId' | 'title'>[]
  books: readonly Pick<BookRecord, 'id' | 'name'>[]
  templates: readonly Pick<NoteSummary, 'id' | 'title'>[]
  editing: boolean
  workspaceIds?: ReadonlySet<string> | undefined
  onCancel: () => void
  onConfirm: (choice: DailyChoice) => void
}) {
  const { notes, books, templates, editing, workspaceIds } = props
  const { dailyNotebook, dailyTemplate, dailyTitleFormat } = useEditorSettings()
  const bookId = dailyNotebookId(dailyNotebook, books)
  const locale = currentLocale()
  const weekStart = weekStartOf(locale)
  const today = dayOf(useNow())
  const navigation = useMonthNavigation(today)
  const selected = navigation.focusDay
  const { year, month } = selected
  const id = useId()
  const dialog = useModalDialog({
    onCancel: props.onCancel,
    followClose: true,
    onOpen: () =>
      dialog.ref.current?.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')?.focus(),
  })

  const page = useMemo(() => {
    const first = { year, month, day: 1 }
    const days = monthGrid(first, weekStart, { today: first, selected: first, bounds: {} })
    const titles = days.map((day) => dailyTitle(dailyTitleFormat, noon(day)))
    const entries = dailyEntries(notes, bookId, titles)
    return days.map((day, i) => {
      const title = titles[i]!
      return { ...day, title, entry: entries.get(title) }
    })
  }, [notes, bookId, year, month, weekStart, dailyTitleFormat])
  const cells = page.map((day) => ({
    ...day,
    today: sameDay(today, day),
    selected: sameDay(selected, day),
    mark: day.entry ? t('sidebar.dailyMarked') : undefined,
  }))
  const { title, entry } = cells.find((day) => day.selected)!
  const destination = entry ? entry.note.bookId : bookId
  const book = books.find((item) => item.id === destination)
  const template = !entry && templates.find((item) => item.id === dailyTemplate)
  const bookName = book?.name ?? t('note.noBook')
  const templateName = template && (template.title || t('note.untitled'))
  const leaves = workspaceIds && (destination === null || !workspaceIds.has(destination))
  const blocked = !entry && !editing
  const confirm = () => {
    if (blocked) return
    // Keep the current local time for template variables, even in a repeated hour. If the
    // selected day skips this time, noon still belongs to that day.
    const at = pendingAt({ ...pendingOf(Date.now()), day: selected }) ?? noon(selected)
    // Native close restores the sidebar button. Do this before the new note
    // takes the keyboard so the first Enter cannot reopen the calendar.
    dialog.ref.current?.close('confirm')
    props.onConfirm({
      at,
      settings: { dailyNotebook, dailyTemplate, dailyTitleFormat },
      create: !entry,
    })
  }

  return (
    <dialog
      {...dialog}
      onClose={(event) => {
        if (event.currentTarget.returnValue !== 'confirm') dialog.onClose?.(event)
      }}
      className="confirm daily-calendar"
      aria-label={t('sidebar.dailyCalendar')}
    >
      <div className="daily-calendar-heading">
        <span className="daily-calendar-name">
          <Icon name="notes.today" size="md" />
          {t('generalSettings.dailyNotes')}
        </span>
        <span className="daily-calendar-legend">{t('sidebar.dailyLegend')}</span>
      </div>
      <div>
        <MonthGrid
          locale={locale}
          weekStart={weekStart}
          today={today}
          todayText
          cells={cells}
          navigation={navigation}
          onActivate={entry ? confirm : undefined}
        />
      </div>
      <div className="daily-calendar-entry" id={id} aria-live="polite" aria-atomic="true">
        <strong>{title}</strong>
        <span className="daily-calendar-target">
          <Icon name="notebook" size="sm" />
          <span className="visually-hidden">{t('generalSettings.dailyNotebook')} </span>
          <bdi title={bookName}>{bookName}</bdi>
          {templateName ? (
            <>
              <Icon name="templates" size="sm" />
              <span className="visually-hidden">{t('generalSettings.dailyTemplate')} </span>
              <bdi title={templateName}>{templateName}</bdi>
            </>
          ) : null}
        </span>
        {entry && entry.count > 1 ? (
          <span>
            {format(t('sidebar.dailyDuplicates'), { count: formatNumber(entry.count, locale) })}
          </span>
        ) : null}
        {blocked ? (
          <span>{t('noteList.empty.readOnly')}</span>
        ) : leaves ? (
          <span>{t('sidebar.dailyLeaves')}</span>
        ) : null}
      </div>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={props.onCancel}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          key={entry ? 'open' : 'create'}
          className="button button-default"
          disabled={blocked}
          onClick={confirm}
          aria-describedby={id}
        >
          {entry ? t('linkTip.openNote') : t('sidebar.dailyCreate')}
        </button>
      </div>
    </dialog>
  )
}
