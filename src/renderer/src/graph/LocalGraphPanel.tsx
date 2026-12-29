import type { OpenGraphNote } from './LinkInspection'
import { useEffect, useRef, useState } from 'react'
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
import { shareGraphData } from './graphData'
import { graphReads, readGraph, useGraphOwner, useGraphSemantic } from './graphReads'
import { GraphCanvas } from './GraphCanvas'
import { loadLocalGraphSettings, saveLocalGraphSettings, type LocalGraphSettings } from './settings'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; core: Core; noteId: string; view: GraphData }
  | { kind: 'failed' }

const REFRESH_DELAY_MS = 120
export function LocalGraphPanel(props: {
  core: Core | undefined
  noteId: string
  updatedAt?: number | undefined
  shown: boolean
  onOpenNote: OpenGraphNote
  onExpand?: ((noteId: string) => void) | undefined
}) {
  const { core, noteId, updatedAt, shown, onOpenNote, onExpand } = props
  const owner = useGraphOwner(shown ? core : undefined)
  const ready = useRef<{ core: Core; key: string } | undefined>(undefined)
  const lastInput = useRef<
    { noteId: string; depth: number; updatedAt: number | undefined } | undefined
  >(undefined)
  const retry = useRef<(() => void) | undefined>(undefined)
  const [settings, setSettings] = useState<LocalGraphSettings>(() => loadLocalGraphSettings())
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' })
  const { available: semanticAvailable, phase: semanticPhase } = useGraphSemantic(
    shown ? core : undefined,
    settings.showSemantic,
  )
  const locale = currentLocale()

  useEffect(() => {
    saveLocalGraphSettings(settings)
  }, [settings])

  useEffect(() => {
    if (!core || !shown || semanticPhase === 'unknown') {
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
      semanticPhase,
    ])
    const previous = lastInput.current
    lastInput.current = { noteId, depth: settings.depth, updatedAt }
    const reads = graphReads(
      (forceFresh) => {
        const reuseSnapshot =
          !forceFresh && ready.current?.core === core && ready.current.key === key
        ready.current = undefined
        return readGraph(core, {
          snapshotOwner: owner.current,
          focus: noteId,
          reuseSnapshot,
          depth: settings.depth,
          incoming: settings.incoming,
          outgoing: settings.outgoing,
          neighborLinks: settings.neighborLinks,
          showSemantic: semanticPhase !== 'off',
          showTags: settings.showTags,
          colorMode: settings.colorMode,
        })
      },
      (view) => {
        ready.current = { core, key }
        setLoad((last) => ({
          kind: 'ready',
          core,
          noteId,
          view: shareGraphData(
            last.kind === 'ready' && last.core === core && last.noteId === noteId
              ? last.view
              : undefined,
            view,
          ),
        }))
      },
      (error) => {
        console.warn('W_LOCAL_GRAPH_FAILED', errorCode(error))
        setLoad({ kind: 'failed' })
      },
    )
    const editing =
      previous?.noteId === noteId &&
      (previous.depth !== settings.depth || previous.updatedAt !== updatedAt)
    const pending = editing ? window.setTimeout(reads.start, REFRESH_DELAY_MS) : undefined
    if (!editing) reads.start()
    const changed = () => {
      window.clearTimeout(pending)
      ready.current = undefined
      reads.changed()
    }
    retry.current = () => {
      window.clearTimeout(pending)
      reads.retry()
    }
    window.addEventListener(DB_CHANGED, changed)
    return () => {
      reads.dispose()
      retry.current = undefined
      window.clearTimeout(pending)
      window.removeEventListener(DB_CHANGED, changed)
    }
  }, [
    core,
    noteId,
    updatedAt,
    shown,
    owner,
    semanticPhase,
    settings.depth,
    settings.incoming,
    settings.outgoing,
    settings.neighborLinks,
    settings.showTags,
    settings.colorMode,
  ])

  if ((!shown || !core) && load.kind !== 'loading') setLoad({ kind: 'loading' })
  const view =
    load.kind === 'ready' && load.core === core && load.noteId === noteId ? load.view : undefined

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
                setLoad({ kind: 'loading' })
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

      <GraphConnections
        core={core}
        key={noteId}
        view={view}
        noteId={noteId}
        onOpenNote={onOpenNote}
      />
    </div>
  )
}
