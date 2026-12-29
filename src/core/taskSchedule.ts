import type { LibraryTask } from './storage'

export type TaskRepeat = 'daily' | 'weekly' | 'monthly'
export type TaskFilter = 'today' | 'overdue' | 'scheduled' | 'reminders'
export interface TaskSchedule {
  due?: string
  repeat?: TaskRepeat | undefined
  remind?: string | undefined
}
export type TaskEdit = 'toggle' | TaskSchedule

// A changed label or schedule at the same checkbox position is a new reminder.
export function taskReminderKey({ noteId, at, text }: LibraryTask) {
  return noteId + ':' + at + ':' + text
}

const pad = (n: number) => String(n).padStart(2, '0')
export function taskDay(now = new Date()) {
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-')
}

function validDay(day: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false
  const date = new Date(day + 'T00:00Z')
  return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(day)
}

export function nextTaskDay(day: string, repeat: TaskRepeat) {
  const date = new Date(day + 'T00:00Z')
  if (repeat === 'monthly') {
    const n = date.getUTCDate()
    date.setUTCMonth(date.getUTCMonth() + 2, 0)
    date.setUTCDate(Math.min(n, date.getUTCDate()))
  } else date.setUTCDate(date.getUTCDate() + (repeat === 'weekly' ? 7 : 1))
  return date.toISOString().slice(0, 10)
}

// A fixed prefix keeps dates visible even in the bounded task index. Inline examples stay literal.
function parse(text: string) {
  const match =
    /^@due\((\d{4}-\d\d-\d\d)\)(?: @repeat\((daily|weekly|monthly)\))?(?: @remind\((([01]\d|2[0-3]):[0-5]\d)\))?(?:[ \t]|$)/.exec(
      text,
    )
  if (!match || !match[1] || !validDay(match[1])) return
  return {
    length: match[0].length,
    schedule: { due: match[1], repeat: match[2] as TaskRepeat | undefined, remind: match[3] },
  }
}

export function taskSchedule(text: string): TaskSchedule {
  return parse(text)?.schedule ?? {}
}
export function taskLabelText(text: string) {
  return text.slice(parse(text)?.length ?? 0)
}
export function taskPrefix({ due, repeat, remind }: TaskSchedule) {
  if (!due && !repeat && !remind) return ''
  if (
    !due ||
    !validDay(due) ||
    (repeat !== undefined && !['daily', 'weekly', 'monthly'].includes(repeat)) ||
    (remind !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(remind))
  )
    throw new Error('E_TASK_DATE')
  return (
    '@due(' +
    due +
    ')' +
    (repeat ? ' @repeat(' + repeat + ')' : '') +
    (remind ? ' @remind(' + remind + ')' : '')
  )
}

export function taskMarker(filter: TaskFilter, today: string) {
  if (filter === 'reminders') return '@remind('
  if (filter === 'today') return '@due(' + today + ')'
  return '@due('
}
