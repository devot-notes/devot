import { useSheetRows } from './sheetRows'
import { useEffect, useMemo, useState } from 'react'
import type { AgentOperation } from './agentReviews'
import { exactDate } from './format'
import { currentLocale, t, type MessageKey } from './i18n'
import { useModalDialog } from './modalDialog'

const labels: Partial<Record<string, MessageKey>> = {
  'notes.update': 'agentReview.update',
  'notes.create': 'agentReview.create',
  'notes.append': 'agentReview.append',
  'notes.trash': 'agentReview.trash',
  'notes.files.create': 'agentReview.file',
  'notebooks.create': 'agentReview.book',
}

export function AgentHistoryDialog({
  core,
  notes,
  books,
  onClose,
}: {
  core: { agentOperationHistory: () => Promise<AgentOperation[]> }
  notes: readonly { id: string; title: string }[]
  books: readonly { id: string; name: string }[]
  onClose: () => void
}) {
  const dialog = useModalDialog({ onCancel: onClose, followClose: true })
  const [result, setResult] = useState<{
    core: typeof core
    attempt: number
    rows: AgentOperation[] | null
  }>()
  const [attempt, retry] = useState(0)
  const entries = result?.core === core && result.attempt === attempt ? result.rows : undefined
  const keyOf = (entry: AgentOperation) => entry.receipt.id + entry.action
  const rowProps = useSheetRows(entries?.map(keyOf) ?? [])
  useEffect(() => {
    let active = true
    void core.agentOperationHistory().then(
      (rows) => {
        if (active) setResult({ core, attempt, rows })
      },
      () => {
        if (active) setResult({ core, attempt, rows: null })
      },
    )
    return () => {
      active = false
    }
  }, [core, attempt])
  const titles = useMemo(
    () => new Map(notes.map((n) => [n.id, n.title || t('note.untitled')])),
    [notes],
  )
  const names = useMemo(() => new Map(books.map((b) => [b.id, b.name])), [books])
  const book = (id: string | null) => (id ? (names.get(id) ?? id) : '')
  const title = (id: string) => titles.get(id) ?? id
  const locale = currentLocale()
  return (
    <dialog {...dialog} className="sheet ai-edit" aria-labelledby="agent-activity-title">
      <h2 id="agent-activity-title" className="sheet-title">
        {t('agentReview.history')}
      </h2>
      <p className="sheet-detail">{t('agentReview.historyDetail')}</p>
      {entries === null ? (
        <p className="sheet-error" role="alert">
          {t('agentReview.historyError')}{' '}
          <button
            className="button"
            onClick={() => {
              retry((n) => n + 1)
            }}
          >
            {t('aiEdit.retry')}
          </button>
        </p>
      ) : !entries?.length ? (
        <p role="status" className="sheet-detail">
          {t(entries ? 'agentReview.historyEmpty' : 'agentReview.loading')}
        </p>
      ) : (
        <section
          className="ai-edit-diff agent-activity"
          data-sheet-list=""
          aria-labelledby="agent-activity-title"
        >
          {entries.map((entry) => {
            const { actor, id } = entry.receipt
            const name = actor.kind === 'mcp' ? 'MCP · ' + actor.name : t('agentReview.http')
            const action =
              entry.action === 'direct'
                ? t(labels[entry.receipt.operation] ?? 'agentReview.update')
                : t(entry.action === 'undo' ? 'agentReview.undo' : 'agentReview.approve')
            return (
              <details key={keyOf(entry)}>
                <summary {...rowProps(keyOf(entry))}>
                  <strong>{name}</strong> · {action}
                  {entry.action === 'direct' && <> · {t(`agentReview.${entry.receipt.outcome}`)}</>}
                  <span>{exactDate(entry.at, locale)}</span>
                </summary>
                {entry.action === 'direct' ? (
                  <>
                    {entry.receipt.error && <p className="sheet-error">{entry.receipt.error}</p>}
                    {entry.receipt.commits.map((c, i) => {
                      if (c.kind === 'tag')
                        return (
                          <p key={i}>
                            {t('agentReview.tag')} · {c.tagId}
                          </p>
                        )
                      if (c.kind === 'book') return <p key={i}>{book(c.bookId)}</p>
                      if (c.kind === 'purge')
                        return (
                          <p key={i}>
                            {t('agentReview.purge')} · {c.noteId}
                          </p>
                        )
                      const scope =
                        c.source && c.target !== c.source
                          ? book(c.source) + ' → ' + book(c.target)
                          : book(c.target)
                      const change =
                        c.kind === 'note'
                          ? c.before + ' → ' + c.after
                          : c.kind === 'file'
                            ? t('agentReview.file')
                            : t(c.present ? 'agentReview.addTag' : 'agentReview.removeTag')
                      return (
                        <p key={i}>
                          {title(c.noteId)} · {scope} · {change}
                        </p>
                      )
                    })}
                  </>
                ) : (
                  entry.receipt.items.map((row) => (
                    <p key={row.id}>
                      {title(row.id)} · {book(row.bookId)} · {row.before}
                      {row.after !== undefined && <> → {row.after}</>} ·{' '}
                      {t(`agentReview.${row.outcome}`)}
                    </p>
                  ))
                )}
                <code>{id}</code>
              </details>
            )
          })}
        </section>
      )}
      <div className="confirm-actions">
        <button className="button" onClick={onClose}>
          {t('agentReview.close')}
        </button>
      </div>
    </dialog>
  )
}
