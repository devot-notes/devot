import { tasksIn } from './extract'
import { frontMatterEnd } from './frontMatterHead'
import { bodyExcerpt, foldText } from './search'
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
  const needle = foldText(term)
  let found: TaskLine | undefined
  visitTaskLines(body, (row) => {
    const { checked, text } = row
    if (field !== 'task' && checked !== (field === 'task-done')) return false
    if (!foldText(text).includes(needle)) return false
    found = row
    return true
  })
  return found
}

export function matchingTask(body: string, term: string, field: string) {
  return matchingLine(body, term, field)?.text
}

export function taskMatch(body: string, query: NoteQuery) {
  for (const t of query.text) {
    if (t.negate || !t.field.startsWith('task')) continue
    const row = matchingLine(body, t.value, t.field)
    if (row) {
      const { at, checked, text } = row
      return { task: { at, checked }, excerpt: bodyExcerpt(text, [t.value]) }
    }
  }
  return undefined
}
