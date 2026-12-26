import { tasksIn } from './extract'
import { frontMatterEnd } from './frontMatterHead'
import { bodyExcerpt, foldText } from './search'
import type { NoteQuery } from './storage'

export interface TaskLine {
  /** UTF-16 offset of the mark inside the brackets in the original Markdown. */
  at: number
  checked: boolean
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
export function matchingTask(body: string, term: string, field: string) {
  const needle = foldText(term)
  let found: string | undefined
  visitTaskLines(body, ({ checked, text }) => {
    if (field !== 'task' && checked !== (field === 'task-done')) return false
    if (!foldText(text).includes(needle)) return false
    found = text
    return true
  })
  return found
}

export function taskExcerpt(body: string, query: NoteQuery) {
  for (const t of query.text) {
    if (t.negate || !t.field.startsWith('task')) continue
    const line = matchingTask(body, t.value, t.field)
    if (line) return bodyExcerpt(line, [t.value])
  }
  return undefined
}
