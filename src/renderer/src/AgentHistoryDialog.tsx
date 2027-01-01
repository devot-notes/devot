import { useSheetRows } from './sheetRows'
import { useEffect, useMemo, useState, useRef } from 'react'
import type { AgentOperation } from './agentReviews'
import { activityRows, filterActivity, type ActivityRow } from './agentActivity'
import { HistoryFilter } from './HistoryTools'
import { formatNumber } from './format'
import { currentLocale, t, format } from './i18n'
import { useModalDialog } from './modalDialog'

const filters = [
  ['all', 'agentReview.allActivity'],
  ['issues', 'agentReview.issues'],
  ['direct', 'agentReview.direct'],
  ['approve', 'agentReview.approved'],
  ['undo', 'agentReview.undoActivity'],
] as const

function ActivityDetails({
  row,
  summary,
  onOpenNote,
}: {
  onOpenNote?: ((id: string) => void) | undefined
  row: ActivityRow
  summary: ReturnType<ReturnType<typeof useSheetRows>>
}) {
  const [open, setOpen] = useState(false)
  const locale = currentLocale()
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary {...summary}>
        <strong>{row.name}</strong> · {row.action}
        {row.summary && (
          <>
            {' '}
            · <strong>{row.summary}</strong>
          </>
        )}
        {row.items.length < row.total && (
          <>
            {' '}
            ·{' '}
            {format(t('agentReview.showing'), {
              count: formatNumber(row.items.length, locale),
              total: formatNumber(row.total, locale),
            })}
          </>
        )}
        <span>{row.date}</span>
      </summary>
      {row.error && <p className="sheet-error">{row.error}</p>}
      {(open || row.items.length <= 3) &&
        row.items.map((item, index) => {
          const note = item.note
          const content =
            note && onOpenNote ? (
              <>
                <button
                  className="activity-note"
                  type="button"
                  title={t('linkTip.openNote')}
                  onClick={() => onOpenNote(note.id)}
                >
                  {note.title}
                </button>
                {item.text.slice(note.title.length)}
              </>
            ) : (
              item.text
            )
          return <p key={index}>{item.issue ? <strong>{content}</strong> : content}</p>
        })}
      <code>{row.id}</code>
    </details>
  )
}

export function AgentHistoryDialog({
  core,
  notes,
  books,
  onClose,
  onOpenNote,
}: {
  onOpenNote?: (id: string) => void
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
  const locale = currentLocale()
  const [text, setText] = useState('')
  const [kind, setKind] = useState('all')
  const list = useRef<HTMLElement>(null)
  const rows = useMemo(
    () => activityRows(entries ?? [], notes, books, locale),
    [entries, notes, books, locale],
  )
  const filtered = useMemo(() => filterActivity(rows, kind, text), [rows, kind, text])
  const rowProps = useSheetRows(filtered.map((row) => row.key))
  useEffect(() => {
    let active = true
    void core.agentOperationHistory().then(
      (found) => {
        if (active) setResult({ core, attempt, rows: found })
      },
      () => {
        if (active) setResult({ core, attempt, rows: null })
      },
    )
    return () => {
      active = false
    }
  }, [core, attempt])
  return (
    <dialog {...dialog} className="sheet ai-edit" aria-labelledby="agent-activity-title">
      <h2 id="agent-activity-title" className="sheet-title">
        {t('agentReview.history')}
      </h2>
      <p className="sheet-detail">{t('agentReview.historyDetail')}</p>
      {!!entries?.length && (
        <HistoryFilter
          text={text}
          onSearch={setText}
          kind={kind}
          onPick={setKind}
          label={t('agentReview.filterActivity')}
          options={filters}
          onDown={() => list.current?.querySelector<HTMLElement>('summary[tabindex="0"]')?.focus()}
        />
      )}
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
      ) : !filtered.length ? (
        <p className="sheet-detail" role="status">
          {t('agentReview.noActivityMatches')}
        </p>
      ) : (
        <section
          ref={list}
          className="ai-edit-diff agent-activity"
          data-sheet-list=""
          aria-labelledby="agent-activity-title"
        >
          {filtered.map((row) => (
            <ActivityDetails
              key={row.key}
              row={row}
              summary={rowProps(row.key)}
              onOpenNote={onOpenNote}
            />
          ))}
        </section>
      )}
      <div className="confirm-actions">
        {entries !== null && (
          <button
            className="button"
            type="button"
            disabled={entries === undefined}
            onClick={() => retry((n) => n + 1)}
          >
            {t('agentReview.refresh')}
          </button>
        )}
        <button className="button" onClick={onClose}>
          {t('agentReview.close')}
        </button>
      </div>
    </dialog>
  )
}
