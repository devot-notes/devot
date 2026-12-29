import { suggestions } from './suggestions'
import { useLinkInspection, type OpenGraphNote, type InspectionProps } from './LinkInspection'
import { useMemo, useState } from 'react'
import type { GraphView as GraphData } from '../../../core/graph'
import { format, t } from '../i18n'
import { isImeKey } from '../ime'
import { Icon } from '../icons/Icon'
import './localGraph.css'

const CONNECTION_PAGE = 32

interface DirectConnection {
  id: string
  title: string
  score?: number | undefined
  direction: 'in' | 'out' | 'both' | 'semantic'
}

export function GraphConnections({
  reviewLink,
  core,
  workspaceBookIds,
  view,
  noteId,
  compact = false,
  onOpenNote,
}: {
  view: GraphData | undefined
  compact?: boolean
  noteId: string
  onOpenNote: OpenGraphNote
} & InspectionProps) {
  const inspect = useLinkInspection(view, { core, workspaceBookIds, reviewLink }, onOpenNote)
  const connections = useMemo<DirectConnection[]>(() => {
    if (!view) return []
    const focusIdx = view.notes.findIndex((n) => n.id === noteId)
    if (focusIdx < 0) return []
    const seen = new Map<string, DirectConnection>()
    for (const edge of view.edges) {
      if (edge.source !== focusIdx && edge.target !== focusIdx) continue
      const otherIdx = edge.source === focusIdx ? edge.target : edge.source
      const other = view.notes[otherIdx]
      if (!other || other.kind !== 'note') continue
      const dir: DirectConnection['direction'] =
        edge.kind === 'semantic'
          ? 'semantic'
          : edge.bidirectional
            ? 'both'
            : edge.source === focusIdx
              ? 'out'
              : 'in'
      const prev = seen.get(other.id)
      if (!prev || prev.direction === 'semantic') {
        seen.set(other.id, { id: other.id, title: other.title, direction: dir, score: edge.score })
      }
    }
    return [...seen.values()]
  }, [view, noteId])

  const ideas = useMemo(
    () => (compact && view ? suggestions(view, noteId) : []),
    [compact, view, noteId],
  )
  const focused = view?.notes.find((n) => n.id === noteId)
  const pageSize = compact ? 5 : CONNECTION_PAGE
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const searchable = connections.length > pageSize
  const query = searchable ? filter.trim().normalize('NFKC').toLowerCase() : ''
  const matches = query
    ? connections.filter(({ title }) =>
        (title || t('note.untitled')).normalize('NFKC').toLowerCase().includes(query),
      )
    : connections
  const changeFilter = (text: string) => {
    setFilter(text)
    setLimit(pageSize)
  }
  if (!connections.length && !compact) return null
  return (
    <div className="local-graph-list">
      <div className="local-graph-list-head">
        <span>{t(compact ? 'graph.visibleConnections' : 'graph.connections')}</span>
        <span aria-live="polite">{matches.length}</span>
      </div>
      {searchable && (
        <label className="local-graph-search">
          <Icon name="search" size="xs" />
          <input
            type="search"
            className="graph-search-input"
            value={filter}
            aria-label={t('graph.filterConnections')}
            placeholder={t('graph.filterConnections')}
            onChange={(e) => changeFilter(e.target.value)}
            onKeyDown={(event) => {
              if (isImeKey(event.nativeEvent)) return
              if (event.key === 'Escape' && filter) {
                event.stopPropagation()
                event.preventDefault()
                changeFilter('')
              } else if (event.key === 'Enter' && matches[0]) {
                event.preventDefault()
                onOpenNote(matches[0].id, { newWindow: event.shiftKey })
              }
            }}
          />
        </label>
      )}
      {matches.length === 0 && (
        <p className="local-graph-zero">
          {t(query ? 'graph.noConnections' : 'graph.noVisibleConnections')}
        </p>
      )}
      <ul>
        {matches.slice(0, limit).map((item) => {
          const citation = focused
            ? item.direction === 'in'
              ? inspect(item, focused, false)
              : inspect(
                  focused,
                  item,
                  item.direction === 'semantic' ? 'semantic' : item.direction === 'both',
                )
            : undefined
          return (
            <li key={item.id}>
              <div className="graph-inspect-row">
                <button
                  type="button"
                  className="local-graph-item"
                  onClick={(e) => onOpenNote(item.id, { newWindow: e.shiftKey })}
                >
                  <span className="local-graph-item-title">{item.title || t('note.untitled')}</span>
                  <span className="local-graph-item-dir">
                    {item.direction === 'semantic' && item.score !== undefined
                      ? format(t('graph.similarity'), { score: item.score.toFixed(2) })
                      : t(
                          item.direction === 'both'
                            ? 'graph.dirBoth'
                            : item.direction === 'out'
                              ? 'graph.dirOutgoing'
                              : item.direction === 'in'
                                ? 'graph.dirIncoming'
                                : 'graph.dirSemantic',
                        )}
                  </span>
                </button>
                {citation?.toggle}
              </div>
              {citation?.detail}
            </li>
          )
        })}
      </ul>
      {!query && ideas.length > 0 && (
        <>
          <div className="local-graph-list-head">{t('graph.suggestions')}</div>
          {ideas.map((item) => (
            <div className="graph-inspect-row" key={item.id}>
              <button
                type="button"
                className="local-graph-item"
                onClick={(e) => onOpenNote(item.id, { newWindow: e.shiftKey })}
              >
                <span className="local-graph-item-title" dir="auto">
                  {item.title || t('note.untitled')}
                </span>
                <span className="local-graph-item-dir">
                  {item.mutual
                    ? format(t('graph.mutual'), { count: String(item.mutual) })
                    : item.tags
                      ? format(t('graph.tagsShared'), { count: String(item.tags) })
                      : t('graph.titleShared')}
                </span>
              </button>
              {reviewLink && (
                <button
                  type="button"
                  className="graph-inspect"
                  aria-label={t('graph.reviewLink') + ' ' + item.title}
                  title={t('graph.reviewLink')}
                  onClick={() => reviewLink(noteId, item.id)}
                >
                  <Icon name="format.link" size="xs" />
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {matches.length > limit && (
        <button
          type="button"
          className="local-graph-more"
          onClick={() => setLimit((n) => n + pageSize)}
        >
          {t('graph.moreConnections')}
        </button>
      )}
    </div>
  )
}
