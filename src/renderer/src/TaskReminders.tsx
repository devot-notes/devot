import { useEffect, useState } from 'react'
import type { LibraryTask } from '../../core/storage'
import { taskSchedule, taskLabelText, taskDay } from '../../core/taskSchedule'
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
  const [notice, setNotice] = useState<{
    bookId: string | undefined
    row: LibraryTask
    dismiss: () => void
  }>()
  useEffect(() => {
    let current = true
    let day = taskDay()
    let timer: number | undefined
    let generation = 0
    let rows: LibraryTask[] = []
    const shown = new Set<string>()
    const check = () => {
      const now = new Date()
      if (day !== taskDay(now)) {
        day = taskDay(now)
        shown.clear()
        rows = []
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
      const key = (row: LibraryTask) => row.noteId + ':' + row.at + ':' + row.text
      const pending = due.find((row) => !shown.has(key(row)))
      if (!pending) {
        setNotice(undefined)
        return
      }
      const dismiss = () => {
        shown.add(key(pending))
        check()
      }
      setNotice((previous) =>
        previous && previous.bookId === bookId && key(previous.row) === key(pending)
          ? previous
          : { bookId, row: pending, dismiss },
      )
    }
    const read = async () => {
      const own = ++generation
      const page = await core
        .taskRows('todo', bookId ? { bookId, filter: null } : undefined, undefined, 'reminders')
        .catch(() => null)
      if (!current || own !== generation) return
      rows = page?.rows ?? []
      check()
    }
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void read(), 1200)
    }
    void read()
    const interval = window.setInterval(check, 30000)
    window.addEventListener(NOTES_LOADED, schedule)
    window.addEventListener('focus', schedule)
    return () => {
      current = false
      window.clearTimeout(timer)
      window.clearInterval(interval)
      window.removeEventListener(NOTES_LOADED, schedule)
      window.removeEventListener('focus', schedule)
    }
  }, [core, bookId])
  if (!notice || notice.bookId !== bookId) return null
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
