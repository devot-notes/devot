import { useCallback, useEffect, useRef, useState } from 'react'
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
import { GraphConnections } from './GraphConnections'
import { GraphCanvas } from './GraphCanvas'
import { loadLocalGraphSettings, saveLocalGraphSettings, type LocalGraphSettings } from './settings'

type LoadState =
  | { kind: 'loading'; generation: number }
  | { kind: 'ready'; generation: number; noteId: string; view: GraphData }
  | { kind: 'failed'; generation: number }

type SemanticAvail = 'unknown' | 'unavailable' | 'locked' | 'starting' | 'indexing' | 'ready'

const SEMANTIC_POLL_MS = 2000
const REFRESH_DELAY_MS = 120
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
  const ready = useRef<{ core: Core; key: string } | undefined>(undefined)
  const lastInput = useRef<
    { noteId: string; depth: number; updatedAt: number | undefined } | undefined
  >(undefined)
  const retry = useRef<(() => void) | undefined>(undefined)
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
    if (!core || !shown || semanticState === 'unknown') {
      ready.current = undefined
      lastInput.current = undefined
      return
    }
    const key = JSON.stringify([
      noteId,
      updatedAt,
      settings.depth,
      settings.incoming,
      settings.outgoing,
      settings.neighborLinks,
      settings.showSemantic && semanticState,
    ])
    const previous = lastInput.current
    lastInput.current = { noteId, depth: settings.depth, updatedAt }
    const loadGraph = (forceFresh = false) => {
      const generation = ++generationRef.current
      const reuseSnapshot = !forceFresh && ready.current?.core === core && ready.current.key === key
      ready.current = undefined
      void core
        .linkGraph({
          focus: noteId,
          reuseSnapshot,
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
              ready.current = { core, key }
              setLoad({ kind: 'ready', generation, noteId, view })
            }
          },
          (e: unknown) => {
            console.warn('W_LOCAL_GRAPH_FAILED', errorCode(e))
            if (generationRef.current === generation) setLoad({ kind: 'failed', generation })
          },
        )
    }
    const editing =
      previous?.noteId === noteId &&
      (previous.depth !== settings.depth || previous.updatedAt !== updatedAt)
    const pending = editing ? window.setTimeout(loadGraph, REFRESH_DELAY_MS) : undefined
    if (!editing) loadGraph()
    const changed = () => {
      window.clearTimeout(pending)
      loadGraph(true)
    }
    retry.current = changed
    window.addEventListener(DB_CHANGED, changed)
    return () => {
      generationRef.current += 1
      retry.current = undefined
      window.clearTimeout(pending)
      window.removeEventListener(DB_CHANGED, changed)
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
  const lonely = view !== undefined && !view.capped && view.edges.length === 0

  const depthText =
    settings.depth === 1
      ? t('graph.hopOne')
      : format(t('graph.depthHops'), { count: String(settings.depth) })
  if (!shown) return null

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
          <div role="alert" className="local-graph-empty">
            {t('graph.failed')}
            <button
              type="button"
              className="graph-capped"
              onClick={() => {
                setLoad({ kind: 'loading', generation: generationRef.current })
                retry.current?.()
              }}
            >
              {t('graph.retry')}
            </button>
          </div>
        ) : lonely ? (
          <p className="local-graph-empty">
            {t(settings.incoming && settings.outgoing ? 'graph.alone' : 'graph.noVisibleLinks')}
          </p>
        ) : null}
      </div>

      {view?.capped && (
        <div className="local-graph-partial" role="status">
          <span>{t('graph.partialLocal')}</span>
          {settings.depth > 1 ? (
            <button type="button" className="graph-capped" onClick={() => update('depth', 1)}>
              {t('graph.oneHop')}
            </button>
          ) : (
            <span>{t('graph.narrowLocal')}</span>
          )}
        </div>
      )}

      <div className="local-graph-controls">
        <label className="graph-slider-row">
          <span className="graph-slider-label">
            <span>{t('graph.depth')}</span>
            <span>{depthText}</span>
          </span>
          <input
            type="range"
            className="graph-slider"
            aria-label={t('graph.depth')}
            aria-valuetext={depthText}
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
          <label className="graph-toggle-row">
            <span>{t('graph.layerArrows')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={settings.showArrows}
              onChange={(e) => update('showArrows', e.target.checked)}
            />
            <span className="graph-switch" aria-hidden />
          </label>
        </div>
      </div>

      <GraphConnections key={noteId} view={view} noteId={noteId} onOpenNote={onOpenNote} />
    </div>
  )
}
