import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorCode } from '../../../core/errors'
import {
  MAX_LOCAL_GRAPH_DEPTH,
  MIN_LOCAL_GRAPH_DEPTH,
  type GraphView as GraphData,
} from '../../../core/graph'
import type { Core } from '../core-client'
import { DB_CHANGED } from '../externalChanges'
import { countOf } from '../format'
import { currentLocale, format, t } from '../i18n'
import { GraphCanvas } from './GraphCanvas'
import { loadLocalGraphSettings, saveLocalGraphSettings, type LocalGraphSettings } from './settings'

type LoadState =
  | { kind: 'loading'; generation: number }
  | { kind: 'ready'; generation: number; noteId: string; view: GraphData }
  | { kind: 'failed'; generation: number }

type SemanticAvail = 'unknown' | 'unavailable' | 'locked' | 'starting' | 'indexing' | 'ready'

const SEMANTIC_POLL_MS = 2000

interface DirectConnection {
  id: string
  title: string
  direction: 'in' | 'out' | 'both' | 'semantic'
}

export function LocalGraphPanel(props: {
  core: Core | undefined
  noteId: string
  updatedAt?: number | undefined
  shown: boolean
  onOpenNote: (id: string, options?: { newWindow?: boolean }) => void
  onExpand?: ((noteId: string) => void) | undefined
}) {
  const { core, noteId, updatedAt, shown, onOpenNote, onExpand } = props
  const generationRef = useRef(0)
  const lastUpdatedRef = useRef<number | undefined>(updatedAt)
  const [settings, setSettings] = useState<LocalGraphSettings>(() => loadLocalGraphSettings())
  const [load, setLoad] = useState<LoadState>({ kind: 'loading', generation: 0 })
  const [semanticState, setSemanticState] = useState<SemanticAvail>('unknown')
  const semanticAvailable = semanticState === 'ready' || semanticState === 'indexing'
  const locale = currentLocale()

  useEffect(() => {
    saveLocalGraphSettings(settings)
  }, [settings])

  const checkSemanticStatus = useCallback(() => {
    if (!core || !shown) return
    void core
      .semanticStatus()
      .then((st) => setSemanticState(st.state))
      .catch(() => setSemanticState('unavailable'))
  }, [core, shown])

  useEffect(() => {
    if (!core || !shown) return
    checkSemanticStatus()
    window.addEventListener(DB_CHANGED, checkSemanticStatus)
    window.addEventListener('focus', checkSemanticStatus)
    return () => {
      window.removeEventListener(DB_CHANGED, checkSemanticStatus)
      window.removeEventListener('focus', checkSemanticStatus)
    }
  }, [core, shown, checkSemanticStatus])

  useEffect(() => {
    if (!core || !shown || (semanticState !== 'starting' && semanticState !== 'indexing')) return
    const timer = window.setInterval(checkSemanticStatus, SEMANTIC_POLL_MS)
    return () => window.clearInterval(timer)
  }, [core, shown, semanticState, checkSemanticStatus])

  useEffect(() => {
    if (!core || !shown || semanticState === 'unknown') return
    lastUpdatedRef.current = updatedAt
    const loadGraph = () => {
      const generation = ++generationRef.current
      void core
        .linkGraph({
          focus: noteId,
          depth: settings.depth,
          incoming: settings.incoming,
          outgoing: settings.outgoing,
          neighborLinks: settings.neighborLinks,
          showSemantic: settings.showSemantic && semanticAvailable,
          showTags: settings.showTags,
          colorMode: settings.colorMode,
        })
        .then(
          (view) => {
            if (generationRef.current === generation) {
              setLoad({ kind: 'ready', generation, noteId, view })
            }
          },
          (e: unknown) => {
            console.warn('W_LOCAL_GRAPH_FAILED', errorCode(e))
            if (generationRef.current === generation) setLoad({ kind: 'failed', generation })
          },
        )
    }
    loadGraph()
    window.addEventListener(DB_CHANGED, loadGraph)
    return () => {
      generationRef.current += 1
      window.removeEventListener(DB_CHANGED, loadGraph)
    }
  }, [
    core,
    noteId,
    updatedAt,
    shown,
    semanticState,
    settings.depth,
    settings.incoming,
    settings.outgoing,
    settings.neighborLinks,
    settings.showSemantic,
    settings.showTags,
    settings.colorMode,
    semanticAvailable,
  ])

  const view = load.kind === 'ready' && load.noteId === noteId ? load.view : undefined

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
        seen.set(other.id, { id: other.id, title: other.title, direction: dir })
      }
    }
    return [...seen.values()]
  }, [view, noteId])

  const update = <K extends keyof LocalGraphSettings>(key: K, value: LocalGraphSettings[K]) =>
    setSettings((prev) => ({ ...prev, [key]: value }))

  const notesText = view
    ? countOf(
        view.notes.filter((n) => n.kind === 'note').length,
        locale,
        'graph.notesOne',
        'graph.notesOther',
      )
    : ''
  const linksText = view
    ? countOf(view.linkCount, locale, 'graph.linksOne', 'graph.linksOther')
    : ''
  const lonely = view !== undefined && view.edges.length === 0

  return (
    <div className="local-graph" data-devot-part="local-graph">
      <div className="local-graph-stage" data-loading={load.kind === 'loading' || undefined}>
        <GraphCanvas
          view={view}
          focus={noteId}
          showArrows={settings.showArrows}
          fitInsets={24}
          compact
          ariaLabel={
            view
              ? format(t('graph.label'), { notes: notesText, links: linksText })
              : t('outline.graph')
          }
          onOpenNote={(id, options) => {
            if (options?.focusOnly && onExpand) {
              onExpand(id)
              return
            }
            onOpenNote(id, options)
          }}
        />
        {onExpand ? (
          <button
            type="button"
            className="local-graph-expand"
            title={t('graph.expandTitle')}
            onClick={() => onExpand(noteId)}
          >
            {t('graph.expand')}
          </button>
        ) : null}
        {load.kind === 'failed' ? (
          <p role="alert" className="local-graph-empty">
            {t('graph.failed')}
          </p>
        ) : lonely ? (
          <p className="local-graph-empty">{t('graph.alone')}</p>
        ) : null}
      </div>

      <div className="local-graph-controls">
        <label className="graph-slider-row">
          <span className="graph-slider-label">
            <span>{t('graph.depth')}</span>
            <span>{format(t('graph.depthHops'), { count: String(settings.depth) })}</span>
          </span>
          <input
            type="range"
            className="graph-slider"
            min={MIN_LOCAL_GRAPH_DEPTH}
            max={MAX_LOCAL_GRAPH_DEPTH}
            step={1}
            value={settings.depth}
            onChange={(e) => update('depth', Number(e.target.value))}
          />
        </label>
        <div className="local-graph-toggles">
          <label className="graph-toggle-row">
            <span>{t('graph.incoming')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={settings.incoming}
              onChange={(e) => update('incoming', e.target.checked)}
            />
            <span className="graph-switch" aria-hidden />
          </label>
          <label className="graph-toggle-row">
            <span>{t('graph.outgoing')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={settings.outgoing}
              onChange={(e) => update('outgoing', e.target.checked)}
            />
            <span className="graph-switch" aria-hidden />
          </label>
          <label className="graph-toggle-row">
            <span>{t('graph.neighborLinks')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={settings.neighborLinks}
              onChange={(e) => update('neighborLinks', e.target.checked)}
            />
            <span className="graph-switch" aria-hidden />
          </label>
          <label
            className="graph-toggle-row"
            data-disabled={!semanticAvailable || undefined}
            title={semanticAvailable ? undefined : t('graph.semanticUnavailable')}
          >
            <span>{t('graph.layerSemantic')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={settings.showSemantic && semanticAvailable}
              disabled={!semanticAvailable}
              onChange={(e) => update('showSemantic', e.target.checked)}
            />
            <span className="graph-switch" aria-hidden />
          </label>
          <label className="graph-toggle-row">
            <span>{t('graph.layerTags')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={settings.showTags}
              onChange={(e) => update('showTags', e.target.checked)}
            />
            <span className="graph-switch" aria-hidden />
          </label>
        </div>
      </div>

      {connections.length > 0 ? (
        <div className="local-graph-list">
          <div className="local-graph-list-head">
            <span>{t('graph.connections')}</span>
            <span>{connections.length}</span>
          </div>
          <ul>
            {connections.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="local-graph-item"
                  onClick={(e) => onOpenNote(item.id, { newWindow: e.shiftKey })}
                >
                  <span className="local-graph-item-title">{item.title || t('note.untitled')}</span>
                  <span className="local-graph-item-dir">
                    {t(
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
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
