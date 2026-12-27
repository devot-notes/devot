import { isHtmlDocument } from '../../../core/htmlDocument'
import { clipChars } from '../../../core/text'
import { taskProgress } from '../../../core/tasks'
import { visitTaskLines } from '../../../core/taskSearch'
import { filterWords } from '../filterWords'
import { headingPath, outlineHeadings, type OutlineHeading } from './headings'

export type TaskScope = 'open' | 'done' | 'all'

const possible = (source: string) => source.includes('[') && !isHtmlDocument(source)

/** Use the same lightweight tally as Note Info until a reader asks for exact task locations. */
export const hasTaskMarkers = (source: string) => possible(source) && taskProgress(source).total > 0

// A heading can span most of a note. Bound the copy sent with each task in its section.
const snippet = (text: string) =>
  text.length <= 120 ? text : clipChars(text.slice(0, 240), 120) + '…'

export function taskOutline(source: string): OutlineHeading[] {
  if (!possible(source)) return []
  const headings = outlineHeadings(source)
  let parent = -1
  let section = ''
  const breaks = /\r\n?|\n/g
  let next = breaks.exec(source)?.index ?? Infinity
  let line = 1
  const seen = new Map<string, number>()
  const rows: OutlineHeading[] = []
  visitTaskLines(source, ({ at, checked, text }) => {
    while (next < at) {
      next = breaks.exec(source)?.index ?? Infinity
      line++
    }
    if ((headings[parent + 1]?.line ?? Infinity) <= line) {
      while ((headings[parent + 1]?.line ?? Infinity) <= line) parent++
      section = [snippet(headingPath(headings, parent)), snippet(headings[parent]!.label)]
        .filter(Boolean)
        .join(' / ')
    }
    const key = JSON.stringify([parent, text])
    seen.set(key, (seen.get(key) ?? 0) + 1)
    rows.push({
      key,
      line,
      label: text,
      parent: -1,
      level: 1,
      hasChildren: false,
      task: { checked, section },
    })
    return false
  })
  // A row in a duplicate group cannot be relocated safely after a duplicate is inserted or removed.
  const occurrence = new Map<string, number>()
  for (const row of rows) {
    const nth = (occurrence.get(row.key) ?? 0) + 1
    occurrence.set(row.key, nth)
    row.key += ':' + nth + '/' + seen.get(row.key)
  }
  return rows
}

export function matchingTasks(rows: readonly OutlineHeading[], scope: TaskScope, query: string) {
  const matches = filterWords(query)
  const shown: number[] = []
  rows.forEach(({ task, label }, index) => {
    if (!task || (scope !== 'all' && task.checked !== (scope === 'done'))) return
    if (!query || matches(label + ' ' + task.section)) shown.push(index)
  })
  return shown
}
