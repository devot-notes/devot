import { REVIEW_WINDOW_MS } from './agentReviews'
import { useStable } from './stable'
import { useEffect, useRef, useState } from 'react'
import type { BatchProposal, BatchReceipt } from '../../core/aiBatch'
import { errorCode } from '../../core/errors'
import { DiffLines } from './DiffLines'
import { dbChanged } from './externalChanges'
import { hostRequest } from './hostRequests'
import { t, format, type MessageKey } from './i18n'
import { useModalDialog } from './modalDialog'
import { Select } from './Select'

const PAGE = 200

export function AgentReviewDialog({
  core,
  preview,
  editing,
  onClose,
}: {
  core: {
    approveAgentBatch: (id: string) => Promise<BatchReceipt>
    undoAgentBatch: (id: string) => Promise<BatchReceipt>
  }
  preview: BatchProposal['preview']
  editing: boolean
  onClose: () => void
}) {
  const [index, select] = useState(0)
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey>()
  const [receipt, setReceipt] = useState<BatchReceipt>()
  const [undone, setUndone] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog({
    onCancel: onClose,
    busy,
    followClose: true,
    onOpen: () => cancel.current?.focus(),
  })
  // Approval replaces the primary action with Undo. Repeated Return must
  // never activate it without an intentional focus change.
  useEffect(() => {
    if (receipt) cancel.current?.focus()
  }, [receipt])
  const dismissIdle = useStable(() => {
    if (!busy && !receipt) onClose()
  })
  useEffect(() => {
    const timer = setTimeout(dismissIdle, REVIEW_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [dismissIdle])
  const item = preview.items[index]!
  const run = async () => {
    if (busy || !editing) return
    setBusy(true)
    setError(undefined)
    try {
      const result = await hostRequest(core, () =>
        receipt ? core.undoAgentBatch(preview.id) : core.approveAgentBatch(preview.id),
      )
      const notes = result.items
        .filter((r) => r.outcome === 'applied' || r.outcome === 'undone')
        .map((r) => r.id)
      if (notes.length) window.dispatchEvent(dbChanged(notes, 'api'))
      if (receipt) {
        setUndone(true)
        setReceipt({
          ...receipt,
          items: receipt.items.map((row) => result.items.find((r) => r.id === row.id) ?? row),
        })
      } else setReceipt(result)
    } catch (e) {
      const code = errorCode(e)
      setError(
        code === 'E_AI_BATCH_CLOSED'
          ? 'agentReview.expired'
          : code === 'E_STORAGE_BUSY'
            ? 'agentReview.busy'
            : 'agentReview.error',
      )
    } finally {
      setBusy(false)
    }
  }
  const actor = preview.actor.kind === 'mcp' ? 'MCP · ' + preview.actor.name : t('agentReview.http')
  const action = !receipt
    ? 'agentReview.approve'
    : !undone && receipt.items.some((r) => r.outcome === 'applied')
      ? 'agentReview.undo'
      : undefined
  return (
    <dialog {...dialog} className="sheet ai-edit" aria-labelledby="proposal-title">
      <h2 id="proposal-title" className="sheet-title">
        {t('agentReview.title')}
      </h2>
      <p className="sheet-detail">
        {format(t(preview.items.length === 1 ? 'agentReview.one' : 'agentReview.many'), {
          actor,
          count: String(preview.items.length),
        })}
      </p>
      {receipt ? (
        <ul className="pick-list" aria-live="polite">
          {receipt.items.map((row, i) => (
            <li key={row.id} className="pick-row">
              <span className="pick-name">
                {preview.items[i]?.bookName} / {preview.items[i]?.title || t('note.untitled')}
              </span>
              <span>{t(`agentReview.${row.outcome}`)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <Select
            aria-label={t('agentReview.note')}
            value={index}
            onChange={(e) => {
              select(Number(e.target.value))
              setPage(0)
            }}
          >
            {preview.items.map((row, i) => (
              <option key={row.id} value={i}>
                {i + 1} · {row.bookName} / {row.title || t('note.untitled')}
              </option>
            ))}
          </Select>
          <section
            key={item.id + ':' + page}
            className="ai-edit-diff"
            tabIndex={0}
            aria-label={t('history.changes')}
          >
            <DiffLines blocks={item.diff.slice(page * PAGE, (page + 1) * PAGE)} />
          </section>
          {item.diff.length > PAGE && (
            <div className="confirm-actions">
              <button className="button" disabled={!page} onClick={() => setPage(page - 1)}>
                {t('agentReview.previous')}
              </button>
              <span>
                {page + 1} / {Math.ceil(item.diff.length / PAGE)}
              </span>
              <button
                className="button"
                disabled={(page + 1) * PAGE >= item.diff.length}
                onClick={() => setPage(page + 1)}
              >
                {t('agentReview.next')}
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="sheet-error" role="alert">
          {t(error)}
        </p>
      )}
      <div className="confirm-actions">
        <button className="button" ref={cancel} disabled={busy} onClick={onClose}>
          {t(receipt ? 'agentReview.close' : 'agentReview.cancel')}
        </button>
        {action && (
          <button
            className="button"
            disabled={busy || !editing || error === 'agentReview.expired'}
            onClick={() => void run()}
          >
            {t(action)}
          </button>
        )}
      </div>
    </dialog>
  )
}
