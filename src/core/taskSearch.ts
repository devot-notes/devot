import {
  taskMarker,
  taskLabelText,
  taskSchedule,
  taskPrefix,
  nextTaskDay,
  type TaskEdit,
  type TaskFilter,
} from './taskSchedule'
import { tasksIn } from './extract'
import { frontMatterEnd } from './frontMatterHead'
import { SEARCH_LIMIT, bodyExcerpt, EXCERPT_CHARS, foldText } from './search'
import type {
  LibraryTask,
  NoteQuery,
  TaskPosition,
  TaskRow,
  TaskState,
  StorageAdapter,
} from './storage'

export interface TaskLine extends TaskPosition {
  text: string
}

export function visitTaskLines(body: string, visit: (task: TaskLine) => boolean) {
  const start = frontMatterEnd(body)
  const line = /[^\r\n]*/y
  tasksIn(body.slice(start), undefined, (from, checked) => {
    line.lastIndex = start + from
    const text = line.exec(body)?.[0].trim() ?? ''
    return visit({ at: start + from - 2, checked, text })
  })
}

/** Browser test store and SQLite test adapter counterpart to storage/search.rs. */
function matchingLine(body: string, term: string, field: string) {
  const stateOnly = field === 'task-state'
  const needle = stateOnly ? '' : foldText(term)
  const either = stateOnly ? term === '*' : field === 'task'
  const done = stateOnly ? term === '1' : field === 'task-done'
  let found: TaskLine | undefined
  visitTaskLines(body, (row) => {
    const { checked, text } = row
    if (!either && checked !== done) return false
    if (needle && !foldText(text).includes(needle)) return false
    found = row
    return true
  })
  return found
}

export function matchingTask(body: string, term: string, field: string) {
  return matchingLine(body, term, field)?.text
}

export function taskMatch(body: string, query: NoteQuery) {
  const first =
    query.text.find((t) => !t.negate && t.field.startsWith('task') && t.field !== 'task-state') ??
    query.text.find((t) => !t.negate && t.field === 'task-state')
  if (!first) return undefined
  const row = matchingLine(body, first.value, first.field)
  if (!row) return undefined
  const { at, checked, text } = row
  const excerpt =
    first.field === 'task-state'
      ? [...text].slice(0, EXCERPT_CHARS).join('')
      : bodyExcerpt(text, [first.value])
  return { task: { at, checked }, excerpt }
}

/** Browser and test storage only. Native storage reads the bounded labels from its index. */
export async function taskRowsFromBodies(
  storage: Pick<StorageAdapter, 'getNote'>,
  ids: readonly string[],
  state: TaskState,
  limit: number,
  term = '',
) {
  const needle = foldText(term)
  const rows: TaskRow[] = []
  for (const noteId of ids) {
    if (rows.length >= limit) break
    const note = await storage.getNote(noteId)
    if (!note) continue
    visitTaskLines(note.bodyMd, ({ at, checked, text }) => {
      if (state !== 'task' && checked !== (state === 'done')) return false
      const index = needle ? foldText(text).indexOf(needle) : 0
      if (index < 0) return false
      const row: TaskRow = {
        noteId,
        bodyVersion: note.bodyVersion,
        at,
        checked,
        text: taskLabel(text),
      }
      if (index > 10) {
        const before = Array.from(text.slice(Math.max(0, index - 20), index))
        if (before.length > 10 || index > 20)
          row.excerpt = taskLabel(
            '…' + before.slice(-10).join('') + text.slice(index, index + 2 * EXCERPT_CHARS),
          )
      }
      rows.push(row)
      return rows.length >= limit
    })
  }
  return rows
}

const taskLabel = (text: string) =>
  [...text.slice(0, EXCERPT_CHARS * 2)].slice(0, EXCERPT_CHARS).join('')

/** Revalidate against the editor replica before navigating to a 1-based line. */
export function taskLocation(row: TaskRow, markdown: string): number | undefined {
  let line: number | undefined
  visitTaskLines(markdown, (task) => {
    if (task.at < row.at) return false
    if (task.at === row.at && task.checked === row.checked && taskLabel(task.text) === row.text) {
      line = 1
      for (let i = 0; i < row.at; i++) if (markdown.charCodeAt(i) === 10) line++
    }
    return true
  })
  return line
}

export function editTaskMarkdown(row: TaskRow, markdown: string, change: TaskEdit) {
  if (taskLocation(row, markdown) === undefined) throw new Error('E_TASK_CHANGED')
  const current = taskSchedule(row.text)
  if (change === 'toggle') {
    if (row.checked || !current.due || !current.repeat)
      return markdown.slice(0, row.at) + (row.checked ? ' ' : 'x') + markdown.slice(row.at + 1)
    change = { ...current, due: nextTaskDay(current.due, current.repeat) }
  }
  const after = row.at + 2
  const end = markdown.indexOf('\n', after)
  const line = markdown.slice(after, end < 0 ? undefined : end)
  const start = after + line.length - line.trimStart().length
  const rest = markdown.slice(start + row.text.length - taskLabelText(row.text).length)
  const prefix = taskPrefix(change)
  return (
    markdown.slice(0, start) +
    (prefix ? (start === after ? ' ' : '') + prefix + (taskLabelText(row.text) ? ' ' : '') : '') +
    rest
  )
}

// Query the indexed marker first. A single note can have more than a page
// of dates, so the date and search predicates must precede the row limit.
export async function scheduledTasks(
  storage: StorageAdapter,
  query: NoteQuery,
  state: TaskState,
  term: string,
  filter: TaskFilter,
  today: string,
) {
  const needle = foldText(term)
  const rows: LibraryTask[] = []
  const batch = SEARCH_LIMIT
  const withinFilter = (text: string) => {
    const { due, remind } = taskSchedule(text)
    if (!due) return false
    if (filter === 'today') return due === today
    if (filter === 'overdue') return due < today
    if (filter === 'reminders') return !!remind && due === today
    return true
  }
  for (let offset = 0; ; offset += batch) {
    const sources = await storage.searchNotes(query, batch, offset)
    if (!sources.length) break
    const ids = sources.map((n) => n.id)
    const before = new Map(sources.map((n) => [n.id, n]))
    const indexed = needle
      ? []
      : await storage.getTaskRows(ids, state, SEARCH_LIMIT + 1, taskMarker(filter, today))
    if (!needle && indexed.length <= SEARCH_LIMIT) {
      const after = new Map((await storage.getSummaries(ids)).map((n) => [n.id, n]))
      for (const task of indexed) {
        const now = after.get(task.noteId)
        const was = before.get(task.noteId)
        if (
          !now ||
          !was ||
          now.bodyVersion !== task.bodyVersion ||
          was.bodyVersion !== task.bodyVersion ||
          now.bookId !== was.bookId ||
          !withinFilter(task.text)
        )
          continue
        rows.push({ ...task, title: now.title, bookId: now.bookId })
      }
    } else {
      // Only read bodies if the index clipped lines we need to inspect.
      for (let i = 0; i < ids.length; i += 12) {
        const part = ids.slice(i, i + 12)
        const bodies = new Map((await storage.getBodies(part)).map((n) => [n.id, n.bodyMd]))
        const after = new Map((await storage.getSummaries(part)).map((n) => [n.id, n]))
        for (const id of part) {
          const source = before.get(id)
          const now = after.get(id)
          const body = bodies.get(id)
          if (
            !body ||
            !source ||
            !now ||
            now.bodyVersion !== source.bodyVersion ||
            now.bookId !== source.bookId
          )
            continue
          visitTaskLines(body, ({ at, text, checked }) => {
            if (state !== 'task' && checked !== (state === 'done')) return false
            if (!withinFilter(text) || (needle && !foldText(text).includes(needle))) return false
            const excerpt = needle ? bodyExcerpt(taskLabelText(text), [term]) : undefined
            rows.push({
              noteId: id,
              bodyVersion: now.bodyVersion,
              title: now.title,
              bookId: now.bookId,
              checked,
              at,
              text: taskLabel(text),
              ...(excerpt ? { excerpt } : {}),
            })
            return rows.length > SEARCH_LIMIT
          })
          if (rows.length > SEARCH_LIMIT) break
        }
        if (rows.length > SEARCH_LIMIT) break
      }
    }
    if (sources.length < batch || rows.length > SEARCH_LIMIT) break
  }
  rows.sort((a, b) =>
    (taskSchedule(a.text).due ?? '').localeCompare(taskSchedule(b.text).due ?? ''),
  )
  return { rows: rows.slice(0, SEARCH_LIMIT), capped: rows.length > SEARCH_LIMIT }
}
