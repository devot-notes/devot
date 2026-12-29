import { useState, useEffect, useRef } from 'react'
import type { GraphLinkReview } from '../../../core/notes/types'
import { dbChanged } from '../externalChanges'
import type { Core } from '../core-client'
import { useModalDialog } from '../modalDialog'
import { format, t } from '../i18n'

type State =
  | 'loading'
  | 'ready'
  | 'unavailable'
  | 'saving'
  | 'saved'
  | 'undoing'
  | 'failed'
  | 'undoFailed'
  | 'undone'

export function GraphLinkSheet({
  core,
  scope,
  from,
  to,
  close,
}: {
  core: Core
  scope: readonly string[] | undefined
  from: string
  to: string
  close: () => void
}) {
  const [reverse, setReverse] = useState(false)
  const [state, setState] = useState<State>('loading')
  const [review, setReview] = useState<GraphLinkReview>()
  const busy = state === 'saving' || state === 'undoing'
  const saved =
    state === 'saved' || state === 'undoing' || state === 'undoFailed' || state === 'undone'
  const dismiss = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (state === 'saved' || state === 'undone' || state === 'undoFailed' || state === 'failed')
      dismiss.current?.focus()
  }, [state])
  const dialog = useModalDialog({ onCancel: close, busy })
  const writing = useRef(false)
  useEffect(() => {
    if (state !== 'loading') return
    let current = true
    void core.reviewGraphLink(reverse ? to : from, reverse ? from : to, scope).then(
      (draft) => {
        if (!current) return
        setReview(draft ?? undefined)
        setState(draft ? 'ready' : 'unavailable')
      },
      () => {
        if (current) setState('failed')
      },
    )
    return () => {
      current = false
    }
  }, [core, scope, from, to, reverse, state])
  const change = async () => {
    if (writing.current || !review || (state !== 'ready' && state !== 'saved')) return
    const undo = state === 'saved'
    writing.current = true
    setState(undo ? 'undoing' : 'saving')
    try {
      if (undo) await core.undoGraphLink(review.sourceId, review.targetId, review.version)
      else await core.appendGraphLink(review, scope)
      window.dispatchEvent(dbChanged([review.sourceId], 'graph'))
      setState(undo ? 'undone' : 'saved')
    } catch {
      setState(undo ? 'undoFailed' : 'failed')
    } finally {
      writing.current = false
    }
  }
  return (
    <dialog {...dialog} className="sheet graph-link-sheet" aria-labelledby="graph-link-heading">
      <h2 id="graph-link-heading" className="sheet-title">
        {t('graph.reviewLink')}
      </h2>
      <div role="status">
        {state === 'loading' ? (
          t('graph.sourceLoading')
        ) : state === 'unavailable' ? (
          t('graph.cannotLink')
        ) : state === 'failed' ? (
          t('graph.linkFailed')
        ) : state === 'undoFailed' ? (
          t('noteInfo.undoMentionFailed')
        ) : state === 'undone' ? (
          t('graph.linkRemoved')
        ) : review ? (
          <>
            <p dir="auto">
              {format(t(saved ? 'graph.linkSaved' : 'graph.linkPlan'), {
                source: review.source || t('note.untitled'),
                target: review.target,
              })}
            </p>
            <pre dir="auto">
              {review.tail && <span>{review.tail}</span>}
              <ins>{review.addition.trimStart()}</ins>
            </pre>
          </>
        ) : null}
      </div>
      <div className="confirm-actions">
        <button type="button" className="button" ref={dismiss} disabled={busy} onClick={close}>
          {t(saved ? 'graph.linkDone' : 'dialog.cancel')}
        </button>
        {!saved && (
          <button
            type="button"
            className="button graph-link-swap"
            disabled={busy || state === 'loading'}
            onClick={() => {
              setReverse(!reverse)
              setState('loading')
            }}
          >
            {t('graph.pathSwap')}
          </button>
        )}
        {state === 'failed' && (
          <button type="button" className="button" onClick={() => setState('loading')}>
            {t('graph.retry')}
          </button>
        )}
        {(state === 'ready' || state === 'saving') && (
          <button
            type="button"
            className="button button-default"
            disabled={busy}
            onClick={() => void change()}
          >
            {t(busy ? 'noteInfo.linking' : 'graph.appendLink')}
          </button>
        )}
        {(state === 'saved' || state === 'undoing') && (
          <button
            type="button"
            className="button graph-link-undo"
            disabled={busy}
            onClick={() => void change()}
          >
            {t('editorMenu.undo')}
          </button>
        )}
      </div>
    </dialog>
  )
}
