import { tasksIn } from './extract'
import { frontMatterEnd } from './frontMatterHead'
import { bodyExcerpt, EXCERPT_CHARS, foldText } from './search'
import type { NoteQuery, TaskPosition } from './storage'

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
