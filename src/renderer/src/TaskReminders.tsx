import { useEffect, useMemo, useState } from 'react'
import type { LibraryTask } from '../../core/storage'
import {
  taskSchedule,
  taskLabelText,
  taskDay,
  taskReminderKey as key,
} from '../../core/taskSchedule'
import type { Core } from './core-client'
import { NOTES_LOADED } from './externalChanges'
import { Notice } from './Notices'
import { t } from './i18n'

export function TaskReminders({
  core,
  bookId,
  onShow,
}: {
  core: Pick<Core, 'taskRows'>
  bookId: string | undefined
  onShow: () => void
}) {
  // A return to the same workspace must not reuse the earlier visit's dismiss callback.
  const visit = useMemo(() => ({ core, bookId }), [core, bookId])
  const [notice, setNotice] = useState<{
    visit: typeof visit
    row: LibraryTask
    dismiss: () => void
  }>()
  useEffect(() => {
    let current = true
    let day = taskDay()
    let timer: number | undefined
    let generation = 0
    let rows: LibraryTask[] = []
    let more = false
    let retry = false
    let excluded = 0
    const shown = new Set<string>()
    const check = () => {
      const now = new Date()
      if (day !== taskDay(now)) {
        day = taskDay(now)
        shown.clear()
        rows = []
        more = false
        setNotice(undefined)
        void read()
        return
      }
      const time =
        String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')
      const due = rows.filter((row) => {
        const schedule = taskSchedule(row.text)
        return schedule.due === day && schedule.remind && schedule.remind <= time
      })
      const pending = due.find((row) => !shown.has(key(row)))
      if (!pending) {
        setNotice(undefined)
        // The page is time ordered. Nothing behind a future reminder can be due.
        // Require a new dismissal before asking again, even after a stale reply.
        if (more && due.length === rows.length && shown.size > excluded) {
          more = false
          void read()
        }
        return
      }
      const dismiss = () => {
        shown.add(key(pending))
        check()
      }
      setNotice((previous) =>
        previous?.visit === visit && key(previous.row) === key(pending)
          ? previous
          : { visit, row: pending, dismiss },
      )
    }
    const read = async () => {
      const own = ++generation
      retry = false
      const dismissed = [...shown]
      const page = await visit.core
        .taskRows(
          'todo',
          visit.bookId ? { bookId: visit.bookId, filter: null } : undefined,
          undefined,
          'reminders',
          dismissed,
        )
        .catch(() => null)
      if (!current || own !== generation) return
      retry = page === null
      rows = page?.rows ?? []
      more = page?.capped ?? false
      excluded = dismissed.length
      check()
    }
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void read(), 1200)
    }
    void read()
    // A transient read failure should not leave the rest of the day silent.
    const interval = window.setInterval(() => {
      if (retry) void read()
      else check()
    }, 30000)
    window.addEventListener(NOTES_LOADED, schedule)
    window.addEventListener('focus', schedule)
    return () => {
      current = false
      window.clearTimeout(timer)
      window.clearInterval(interval)
      window.removeEventListener(NOTES_LOADED, schedule)
      window.removeEventListener('focus', schedule)
    }
  }, [visit])
  if (notice?.visit !== visit) return null
  return (
    <Notice
      role="status"
      text={
        <>
          {t('command.taskReminder')} · {taskSchedule(notice.row.text).remind} ·{' '}
          {taskLabelText(notice.row.text) || t('command.taskBlank')}
        </>
      }
      onDismiss={notice.dismiss}
    >
      <button
        className="button"
        onClick={() => {
          notice.dismiss()
          onShow()
        }}
      >
        {t('command.tasks')}
      </button>
    </Notice>
  )
}
