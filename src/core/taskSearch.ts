import { tasksIn } from './extract'
import { frontMatterEnd } from './frontMatterHead'
import { bodyExcerpt, EXCERPT_CHARS, foldText } from './search'
import type { NoteQuery, TaskPosition, TaskRow, TaskState, StorageAdapter } from './storage'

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
