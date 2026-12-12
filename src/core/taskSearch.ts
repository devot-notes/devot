import { tasksIn } from './extract'
import { frontMatterEnd } from './frontMatterHead'
import { bodyExcerpt, foldText } from './search'
import type { NoteQuery } from './storage'

/** Browser test store and SQLite test adapter counterpart to storage/search.rs. */
export function matchingTask(body: string, term: string, field: string) {
  const text = body.slice(frontMatterEnd(body))
  const needle = foldText(term)
  let found: string | undefined
  tasksIn(text, undefined, (from, checked) => {
    if (field !== 'task' && checked !== (field === 'task-done')) return false
    const rest = text.slice(from)
    const end = rest.search(/[\r\n]/)
    const line = (end < 0 ? rest : rest.slice(0, end)).trim()
    if (!foldText(line).includes(needle)) return false
    found = line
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
