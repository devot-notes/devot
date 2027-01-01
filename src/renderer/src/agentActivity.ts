import type { AgentOperation } from './agentReviews'
import { exactDate, formatNumber } from './format'
import { historySearchText, searchWords } from './historyFilter'
import { format, t, type MessageKey } from './i18n'

const labels: Partial<Record<string, MessageKey>> = {
  'notes.update': 'agentReview.update',
  'notes.create': 'agentReview.create',
  'notes.append': 'agentReview.append',
  'notes.trash': 'agentReview.trash',
  'notes.files.create': 'agentReview.file',
  'notebooks.create': 'agentReview.book',
}

function needsAttention(outcome: string) {
  return (
    outcome === 'partial' || outcome === 'failed' || outcome === 'denied' || outcome === 'conflict'
  )
}

/** Only keep names used by receipts. A large library may have many more notes than this session touched. */
export function activityRows(
  entries: readonly AgentOperation[],
  notes: readonly { id: string; title: string }[],
  books: readonly { id: string; name: string }[],
  locale: string,
) {
  if (!entries.length) return []
  const needed = new Set<string>()
  for (const entry of entries) {
    if (entry.action === 'direct') {
      for (const c of entry.receipt.commits) if ('noteId' in c) needed.add(c.noteId)
    } else for (const item of entry.receipt.items) needed.add(item.id)
  }
  const names = new Map<string, string>()
  for (const note of notes) {
    if (!needed.size) break
    if (needed.delete(note.id)) names.set(note.id, note.title || t('note.untitled'))
  }
  const title = (id: string) => names.get(id) ?? id
  const notebookNames = new Map(books.map((b) => [b.id, b.name]))
  const book = (id: string | null) => (id ? (notebookNames.get(id) ?? id) : t('note.noBook'))

  return entries.map((entry) => {
    const { id, actor } = entry.receipt
    const name = actor.kind === 'mcp' ? 'MCP · ' + actor.name : t('agentReview.http')
    const date = exactDate(entry.at, locale)
    const action =
      entry.action === 'direct'
        ? t(labels[entry.receipt.operation] ?? 'agentReview.update') +
          ' · ' +
          t(`agentReview.${entry.receipt.outcome}`)
        : t(entry.action === 'undo' ? 'agentReview.undo' : 'agentReview.approve')
    const error = entry.action === 'direct' ? entry.receipt.error : undefined
    const detail = (text: string, issue = false, noteId?: string) => ({
      note: noteId && names.has(noteId) ? { id: noteId, title: title(noteId) } : undefined,
      text,
      issue,
      search: text.normalize().toLowerCase(),
    })
    const items =
      entry.action === 'direct'
        ? entry.receipt.commits.map((c) => {
            if (c.kind === 'tag') return detail(t('agentReview.tag') + ' · ' + c.tagId)
            if (c.kind === 'book') return detail(book(c.bookId))
            if (c.kind === 'purge') return detail(t('agentReview.purge') + ' · ' + c.noteId)
            const scope =
              c.source && c.source !== c.target
                ? book(c.source) + ' → ' + book(c.target)
                : book(c.target)
            const change =
              c.kind === 'note'
                ? c.before + ' → ' + c.after
                : c.kind === 'file'
                  ? t('agentReview.file')
                  : t(c.present ? 'agentReview.addTag' : 'agentReview.removeTag')
            return detail([title(c.noteId), scope, change].join(' · '), false, c.noteId)
          })
        : entry.receipt.items.map((row) => {
            const versions =
              row.after === undefined ? String(row.before) : row.before + ' → ' + row.after
            return detail(
              [title(row.id), book(row.bookId), versions, t(`agentReview.${row.outcome}`)].join(
                ' · ',
              ),
              needsAttention(row.outcome),
              row.id,
            )
          })
    const issues = items.filter((item) => item.issue).length
    const problem = entry.action === 'direct' ? needsAttention(entry.receipt.outcome) : issues > 0
    const summary = issues
      ? format(t(issues === 1 ? 'agentReview.oneIssue' : 'agentReview.manyIssues'), {
          count: formatNumber(issues, locale),
          total: formatNumber(items.length, locale),
        })
      : undefined
    // No process or session identifiers, tokens, request arguments or note bodies.
    const search = historySearchText(entry.at, [id, name, action, summary, date, error].join(' '))
    return {
      key: id + entry.action,
      kind: entry.action,
      id,
      name,
      date,
      action,
      error,
      items,
      problem,
      summary,
      search,
      total: items.length,
    }
  })
}

export type ActivityRow = ReturnType<typeof activityRows>[number]

/** A notebook and a title in a search must belong to the same item. An error
 * on a direct write applies to the whole request, so retain the completed writes. */
export function filterActivity(rows: readonly ActivityRow[], kind: string, text: string) {
  const words = searchWords(text)
  return rows.flatMap((row) => {
    if (kind === 'issues' ? !row.problem : kind !== 'all' && row.kind !== kind) return []
    const remaining = words.filter((word) => !row.search.includes(word))
    const onlyProblems = kind === 'issues' && row.kind !== 'direct'
    if (!remaining.length && !onlyProblems) return [row]
    const items = row.items.filter(
      (item) =>
        (!onlyProblems || item.issue) && remaining.every((word) => item.search.includes(word)),
    )
    return items.length ? [{ ...row, items }] : []
  })
}
