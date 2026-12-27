import { useEffect, useState, useMemo } from 'react'
import type { LinkSource } from '../../../core/notes/types'
import type { Core } from '../core-client'
import { noteLink } from '../../../core/links'
import { CopyTextButton } from '../CopyTextButton'
import { Chevron } from '../Chevron'
import { format, t } from '../i18n'

export type OpenGraphNote = (
  id: string,
  options?: { newWindow?: boolean; source?: LinkSource },
) => void

export interface InspectionProps {
  reviewLink?: ((from: string, to: string) => void) | undefined
  core: Core | undefined
  workspaceBookIds?: readonly string[] | undefined
}
type Endpoint = { id: string; title: string }

function Comparison({
  reviewLink,
  core,
  from,
  to,
  workspaceBookIds,
}: InspectionProps & { from: Endpoint; to: Endpoint }) {
  const [notes, setNotes] = useState<Awaited<ReturnType<Core['compareGraphNotes']>> | 'failed'>()
  useEffect(() => {
    if (!core || notes !== undefined) return
    let current = true
    void core.compareGraphNotes(from.id, to.id, workspaceBookIds).then(
      (data) => {
        if (current) setNotes(data)
      },
      () => {
        if (current) setNotes('failed')
      },
    )
    return () => {
      current = false
    }
  }, [core, from.id, to.id, workspaceBookIds, notes])
  return (
    <div className="graph-source" aria-live="polite">
      {notes === undefined ? (
        t('graph.sourceLoading')
      ) : notes === 'failed' ? (
        <button type="button" onClick={() => setNotes(undefined)}>
          {t('graph.retry')}
        </button>
      ) : !notes ? (
        t('graph.pairMissing')
      ) : (
        <>
          <span>{t('graph.pairHint')}</span>
          {notes.map((n) => (
            <div key={n.id}>
              <strong dir="auto">{n.title || t('note.untitled')}</strong>
              {n.excerpt && <blockquote dir="auto">{n.excerpt}</blockquote>}
            </div>
          ))}
          {reviewLink && (
            <button
              type="button"
              className="graph-link-review"
              onClick={() => reviewLink(from.id, to.id)}
            >
              {t('graph.reviewLink')}
            </button>
          )}
          <CopyTextButton
            label={t('graph.copyPair')}
            text={notes.map((n) => '- ' + noteLink(n.title || t('note.untitled'), n.id)).join('\n')}
            warning="Could not copy note links"
          />
        </>
      )}
    </div>
  )
}

function Citation({
  from,
  to,
  core,
  workspaceBookIds,
  onOpen,
}: InspectionProps & { from: Endpoint; to: Endpoint; onOpen: OpenGraphNote }) {
  const [evidence, setEvidence] = useState<LinkSource | null | 'failed'>()
  useEffect(() => {
    if (!core || evidence !== undefined) return
    let current = true
    void core.linkSource(from.id, to.id, workspaceBookIds).then(
      (value) => {
        if (current) setEvidence(value)
      },
      () => {
        if (current) setEvidence('failed')
      },
    )
    return () => {
      current = false
    }
  }, [core, from.id, to.id, workspaceBookIds, evidence])
  return (
    <div className="graph-source" aria-live="polite">
      <strong>{from.title || t('note.untitled')}</strong>
      {evidence === undefined ? (
        t('graph.sourceLoading')
      ) : evidence === 'failed' ? (
        <button type="button" onClick={() => setEvidence(undefined)}>
          {t('graph.retry')}
        </button>
      ) : !evidence ? (
        t('graph.sourceMissing')
      ) : (
        <>
          <blockquote>
            {evidence.before}
            <mark title={to.title}>{evidence.label || to.title || t('note.untitled')}</mark>
            {evidence.after}
          </blockquote>
          <button type="button" onClick={() => onOpen(from.id, { source: evidence })}>
            {t('graph.sourceJump')}
          </button>
        </>
      )}
    </div>
  )
}

// Keep a single expanded connection per list. A replacement snapshot invalidates
// the whole inspection, including pending reads and any changed scope.
export function useLinkInspection(
  view: object | undefined,
  props: InspectionProps,
  onOpen: OpenGraphNote,
) {
  const snapshot = useMemo(() => (view ? {} : undefined), [view])
  const [active, setActive] = useState<{ snapshot: object; key: string }>()
  return (from: Endpoint, to: Endpoint, both: boolean | 'semantic') => {
    if (!snapshot || !props.core) return
    const key = from.id + '>' + to.id
    const open = active?.snapshot === snapshot && active.key === key
    const label = format(t(both === 'semantic' ? 'graph.comparePair' : 'graph.sourceInspect'), {
      from: from.title || t('note.untitled'),
      to: to.title || t('note.untitled'),
    })
    return {
      toggle: (
        <button
          type="button"
          className="graph-inspect"
          aria-label={label}
          title={label}
          aria-expanded={open}
          onClick={() => setActive(open ? undefined : { snapshot, key })}
        >
          <Chevron open={open} closed="right" />
        </button>
      ),
      detail: open && (
        <div className="graph-sources" key={key}>
          {both === 'semantic' ? (
            <Comparison {...props} from={from} to={to} />
          ) : (
            <>
              <Citation {...props} from={from} to={to} onOpen={onOpen} />
              {both && <Citation {...props} from={to} to={from} onOpen={onOpen} />}
            </>
          )}
        </div>
      ),
    }
  }
}
