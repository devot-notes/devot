import { useEffect, useMemo, useRef, useState } from 'react'
import type { GraphView } from '../../../core/graph'
import type { NoteSummary } from '../../../core/storage'
import type { LinkSource } from '../../../core/notes/types'
import type { Core } from '../core-client'
import { format, t } from '../i18n'
import { useModalDialog } from '../modalDialog'
import { dbChanged } from '../externalChanges'
import { Endpoint, useNoteChoices } from './GraphPathPanel'
import type { OpenGraphNote } from './LinkInspection'

type Props = {
  core: Core
  view: GraphView
  target: string | undefined
  summaries: ReadonlyMap<string, NoteSummary> | undefined
  scope: readonly string[] | undefined
  close: () => void
  onOpen: OpenGraphNote
}

// Only index visible pairs. Read a single body after the user chooses a pair.
function missingPairs(
  view: GraphView,
  target: string | undefined,
  names?: ReadonlyMap<string, string>,
) {
  const rows = []
  for (const edge of view.edges) {
    const from = view.notes[edge.source]!
    const to = view.notes[edge.target]!
    if (from.kind !== 'note' || to.kind !== 'unresolved' || (target && to.id !== target)) continue
    const missing = to.id.slice('unresolved:'.length)
    const title =
      (from.title || names?.get(from.id) || t('note.untitled')) +
      ' · ' +
      from.id.slice(-6) +
      ' → ' +
      missing.slice(-8)
    rows.push({
      id: from.id + '/' + missing,
      source: from.id,
      missing,
      title,
      search: title.normalize('NFKC').toLowerCase() + ' ' + missing,
    })
  }
  return rows
}

type Phase =
  | 'loading'
  | 'ready'
  | 'saving'
  | 'saved'
  | 'undoing'
  | 'undone'
  | 'failed'
  | 'undoFailed'

export function GraphRepairSheet({ core, view, target, summaries, scope, close, onOpen }: Props) {
  const pairs = useMemo(() => missingPairs(view, target), [view, target])
  const [chosen, setChosen] = useState<string>()
  const pair = pairs.find((p) => p.id === chosen) ?? pairs[0]
  const [phase, setPhase] = useState<Phase>('loading')
  const [source, setSource] = useState<LinkSource | null>(null)
  const [replacement, setReplacement] = useState<string>()
  const [written, setWritten] = useState<{ id: string; title: string }>()
  const busy = phase === 'saving' || phase === 'undoing'
  const dialog = useModalDialog({ onCancel: close, busy })
  const dismiss = useRef<HTMLButtonElement>(null)
  const writing = useRef(false)
  const { choices, request, names } = useNoteChoices(
    core,
    true,
    view.notes,
    summaries,
    scope,
    pair?.source,
  )
  const labelled = useMemo(
    () => (names.size ? missingPairs(view, target, names) : pairs),
    [names, pairs, target, view],
  )
  const next = choices.find((n) => n.id === replacement)

  useEffect(() => {
    if (phase !== 'loading' || !pair) return
    let current = true
    void core.missingLinkSource(pair.source, pair.missing, scope).then(
      (hit) => {
        if (!current) return
        setSource(hit)
        setPhase('ready')
      },
      () => {
        if (current) setPhase('failed')
      },
    )
    return () => {
      current = false
    }
  }, [core, pair, scope, phase])
  useEffect(() => {
    if (!busy && phase !== 'loading' && phase !== 'ready') dismiss.current?.focus()
  }, [busy, phase])
  const select = (id: string) => {
    setSource(null)
    setReplacement(undefined)
    setChosen(id)
    setPhase('loading')
  }
  const apply = async () => {
    if (!source || writing.current) return
    const undo = phase === 'saved'
    const dest = undo ? written : next
    if (!dest || (!undo && phase !== 'ready')) return
    writing.current = true
    setPhase(undo ? 'undoing' : 'saving')
    try {
      if (undo) await core.undoGraphRepair(source, dest.id)
      else await core.repairGraphLink(source, dest.id, scope)
      setWritten(dest)
      setPhase(undo ? 'undone' : 'saved')
      window.dispatchEvent(dbChanged([source.noteId], 'graph'))
    } catch {
      setPhase(undo ? 'undoFailed' : 'failed')
    } finally {
      writing.current = false
    }
  }

  return (
    <dialog
      {...dialog}
      className="sheet graph-link-sheet graph-repair"
      aria-labelledby="graph-repair-heading"
    >
      <h2 id="graph-repair-heading" className="sheet-title">
        {t('graph.reviewMissing')}
      </h2>
      {pair &&
        (pairs.length > 1 && !written && !busy ? (
          <Endpoint
            label={t('graph.missingFrom')}
            choices={labelled}
            selected={pair.id}
            exclude={undefined}
            choose={select}
          />
        ) : (
          <p className="sheet-detail" dir="auto">
            {labelled.find((p) => p.id === pair.id)?.title}
          </p>
        ))}
      <div role="status">
        {phase === 'loading' ? (
          t('graph.sourceLoading')
        ) : phase === 'failed' ? (
          t('graph.repairFailed')
        ) : phase === 'undoFailed' ? (
          t('noteInfo.undoMentionFailed')
        ) : phase === 'undone' ? (
          t('graph.repairUndo')
        ) : written ? (
          format(t('graph.repairDone'), { target: written.title })
        ) : source ? (
          <pre dir="auto">
            {source.before}
            <mark>{source.label || source.targetId}</mark>
            {source.after}
          </pre>
        ) : (
          t('graph.missingUnavailable')
        )}
      </div>
      {phase === 'ready' && source && (
        <div className="graph-replacement">
          <Endpoint
            request={request}
            label={t('graph.replaceWith')}
            choices={choices}
            selected={replacement}
            onEdit={() => setReplacement(undefined)}
            exclude={source.noteId}
            choose={setReplacement}
          />
          {next && (
            <p className="sheet-detail" aria-live="polite">
              {format(t('graph.repairPlan'), { target: next.title })}
            </p>
          )}
        </div>
      )}
      <div className="confirm-actions">
        <button ref={dismiss} className="button" type="button" disabled={busy} onClick={close}>
          {t(written ? 'graph.linkDone' : 'dialog.cancel')}
        </button>
        {pair && phase === 'ready' && (
          <button
            className="button"
            type="button"
            onClick={() => {
              close()
              onOpen(pair.source, source ? { source } : undefined)
            }}
          >
            {t(source ? 'graph.sourceJump' : 'linkTip.openNote')}
          </button>
        )}
        {phase === 'failed' && pair && (
          <button type="button" className="button" onClick={() => select(pair.id)}>
            {t('graph.retry')}
          </button>
        )}
        {phase === 'ready' && source && (
          <button
            className="button button-default"
            type="button"
            disabled={!next}
            onClick={() => void apply()}
          >
            {t('graph.repair')}
          </button>
        )}
        {phase === 'saved' && (
          <button className="button graph-link-undo" type="button" onClick={() => void apply()}>
            {t('editorMenu.undo')}
          </button>
        )}
      </div>
    </dialog>
  )
}
