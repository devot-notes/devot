import { GraphRepairSheet } from './GraphRepairSheet'
import { GraphTimeline } from './GraphTimeline'
import { GraphLinkSheet } from './GraphLinkSheet'
import type { LinkSource } from '../../../core/notes/types'
import type { OpenGraphNote } from './LinkInspection'
import { previewsFor } from '../notePreview'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { summaryMatcher } from '../../../core/savedSearches'
import {
  TAG_COLORS,
  type NoteQuery,
  type NoteSummary,
  type SavedSearchRecord,
} from '../../../core/storage'
import { errorCode } from '../../../core/errors'
import type { GraphColorMode, GraphView as GraphData } from '../../../core/graph'
import { sheetOpen } from '../commands/dispatch'
import type { Core } from '../core-client'
import { DB_CHANGED, NOTES_LOADED } from '../externalChanges'
import { countOf } from '../format'
import { currentLocale, format, t } from '../i18n'
import { isImeKey } from '../ime'
import { Icon } from '../icons/Icon'
import { GraphPathPanel, type PathSelection } from './GraphPathPanel'
import { useGraphRoute } from './useGraphRoute'
import { shortestLinkPath } from './linkPath'
import { GraphConnections } from './GraphConnections'
import { shareGraphData } from './graphData'
import { graphReads, readGraph, useGraphOwner, useGraphSemantic } from './graphReads'
import { useSegmentSlide } from '../segmentSlide'
import { GraphCanvas, type GraphCanvasHandle, type GraphViewport } from './GraphCanvas'
import {
  DEFAULT_GLOBAL_SETTINGS,
  loadGlobalGraphSettings,
  saveGlobalGraphSettings,
  type GlobalGraphSettings,
} from './settings'
import type { FitInsets } from './view'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; core: Core; scopeKey: string; view: GraphData }
  | { kind: 'failed' }

const COLOR_MODES: readonly GraphColorMode[] = ['quiet', 'book', 'status', 'tag']
const ZOOM_STEP = 1.25

// One return trip from a note, isolated by library and workspace. Filter text
// and note IDs stay in memory and never enter persisted graph preferences.
const visits = new WeakMap<
  Core,
  {
    workspace: string
    query: string
    focus: string | undefined
    viewport: GraphViewport | undefined
    route: PathSelection | undefined
  }
>()

export function GraphView(props: {
  editing?: boolean
  searches?: readonly { search: SavedSearchRecord; resolved: NoteQuery[] }[]
  summaries?: ReadonlyMap<string, NoteSummary>
  core: Core | undefined
  sidebarToggle?: ReactNode
  initialFocus?: string | undefined
  workspaceName?: string | undefined
  workspaceBookIds?: readonly string[] | undefined
  onOpenNote: OpenGraphNote
  onClose: () => void
}) {
  const {
    core,
    sidebarToggle,
    initialFocus,
    workspaceName,
    workspaceBookIds,
    onOpenNote,
    onClose,
  } = props
  const canvasHandle = useRef<GraphCanvasHandle>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const paletteRef = useRef<HTMLDivElement>(null)
  const owner = useGraphOwner(core)

  const [settings, setSettings] = useState<GlobalGraphSettings>(() => loadGlobalGraphSettings())
  const [layoutForces, setLayoutForces] = useState(settings.forces)
  const retry = useRef<(() => void) | undefined>(undefined)
  const workspace = JSON.stringify(workspaceBookIds?.toSorted() ?? null)
  const [visit] = useState(() => {
    const previous = core && visits.get(core)
    return !initialFocus && previous?.workspace === workspace ? previous : undefined
  })
  useEffect(() => {
    if (core) visits.delete(core)
  }, [core])
  const [queryDraft, setQueryDraft] = useState(visit?.query ?? '')
  const [query, setQuery] = useState(visit?.query ?? '')
  const [focusState, setFocusState] = useState<{
    base: string | undefined
    id: string | undefined
  }>({ base: initialFocus, id: initialFocus ?? visit?.focus })
  const focusId = focusState.base === initialFocus ? focusState.id : initialFocus
  const setFocusId = useCallback(
    (next: string | undefined | ((cur: string | undefined) => string | undefined)) => {
      setFocusState((prev) => {
        const current = prev.base === initialFocus ? prev.id : initialFocus
        const resolved = typeof next === 'function' ? next(current) : next
        return { base: initialFocus, id: resolved }
      })
    },
    [initialFocus],
  )
  const [route, setRoute] = useState<PathSelection | undefined>(visit?.route)
  const [zoomPct, setZoomPct] = useState(100)
  const { available: semanticAvailable, phase: semanticPhase } = useGraphSemantic(
    core,
    settings.showSemantic,
  )
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' })
  const lastReadKeyRef = useRef<string | null>(null)
  // Visibility-only layers can use a settled read without a storage round trip.
  const snapshotReadyRef = useRef(false)
  const failedRef = useRef(false)

  const locale = currentLocale()
  useSegmentSlide(paletteRef, COLOR_MODES.indexOf(settings.colorMode))

  useEffect(() => {
    saveGlobalGraphSettings(settings)
  }, [settings])

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(queryDraft), 120)
    return () => window.clearTimeout(timer)
  }, [queryDraft])

  // Give immediate numeric feedback without queueing a whole simulation for every pointer event.
  useEffect(() => {
    if (settings.forces === layoutForces) return
    const timer = window.setTimeout(() => setLayoutForces(settings.forces), 120)
    return () => window.clearTimeout(timer)
  }, [settings.forces, layoutForces])

  // Keyboard shortcuts scoped to Graph View: `/` focuses filter, Escape clears filter or closes controls.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' && event.key !== 'Escape') return
      if (event.defaultPrevented || isImeKey(event) || sheetOpen()) return
      const target = event.target
      const inField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      if (event.key === '/' && !inField && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }
      if (event.key === 'Escape') {
        if (route && settings.controlsOpen && (!inField || target.closest('.graph-path'))) {
          event.preventDefault()
          setRoute(undefined)
          return
        }
        if (queryDraft) {
          event.preventDefault()
          setQueryDraft('')
          setQuery('')
          return
        }
        if (focusId) {
          event.preventDefault()
          setFocusId(undefined)
          return
        }
        if (settings.controlsOpen) {
          event.preventDefault()
          setSettings((s) => ({ ...s, controlsOpen: false }))
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [queryDraft, focusId, setFocusId, settings.controlsOpen, route])

  const activeWorkspaceIds = settings.workspaceOnly ? workspaceBookIds : undefined
  const scopeKey = JSON.stringify(activeWorkspaceIds?.toSorted() ?? null)
  const [pair, setPair] = useState<{ from: string; to: string; scopeKey: string; core: Core }>()
  if (pair && (pair.core !== core || pair.scopeKey !== scopeKey || !props.editing))
    setPair(undefined)
  const reviewLink =
    props.editing && core
      ? (from: string, to: string) => setPair({ from, to, scopeKey, core })
      : undefined
  const showSemanticActive = settings.showSemantic && semanticAvailable
  const readKey = JSON.stringify([
    scopeKey,
    query.trim(),
    query.trim() || activeWorkspaceIds ? settings.showOrphans : undefined,
    semanticPhase,
    focusId,
  ])

  useEffect(() => {
    if (!core || semanticPhase === 'unknown') return
    const reads = graphReads(
      (forceFresh) => {
        const reuseSnapshot =
          !forceFresh && snapshotReadyRef.current && lastReadKeyRef.current === readKey
        if (!reuseSnapshot) snapshotReadyRef.current = false
        lastReadKeyRef.current = readKey
        failedRef.current = false
        return readGraph(core, {
          snapshotOwner: owner.current,
          ...(activeWorkspaceIds ? { workspaceBookIds: activeWorkspaceIds } : {}),
          ...(query.trim() ? { query } : {}),
          ...(focusId !== undefined ? { retainFocus: focusId } : {}),
          showOrphans: settings.showOrphans,
          showTags: settings.showTags,
          showUnresolved: settings.showUnresolved,
          showSemantic: showSemanticActive,
          colorMode: settings.colorMode,
          forces: layoutForces,
          reuseSnapshot,
        })
      },
      (view) => {
        snapshotReadyRef.current = true
        setLoad((last) => ({
          kind: 'ready',
          core,
          scopeKey,
          view: shareGraphData(
            last.kind === 'ready' && last.core === core && last.scopeKey === scopeKey
              ? last.view
              : undefined,
            view,
          ),
        }))
      },
      (error) => {
        console.warn('W_GRAPH_FAILED', errorCode(error))
        failedRef.current = true
        setLoad({ kind: 'failed' })
      },
    )
    retry.current = reads.retry
    reads.start()
    const onDbChanged = () => {
      // The snapshot is stale from here until this fresh read lands.
      lastReadKeyRef.current = null
      snapshotReadyRef.current = false
      reads.changed()
    }
    // A save that failed and then went through lands as NOTES_LOADED: a failed view reads again.
    const onNotesLoaded = () => {
      if (failedRef.current) onDbChanged()
    }
    window.addEventListener(DB_CHANGED, onDbChanged)
    window.addEventListener(NOTES_LOADED, onNotesLoaded)
    return () => {
      retry.current = undefined
      reads.dispose()
      window.removeEventListener(DB_CHANGED, onDbChanged)
      window.removeEventListener(NOTES_LOADED, onNotesLoaded)
    }
  }, [
    core,
    semanticPhase,
    activeWorkspaceIds,
    scopeKey,
    readKey,
    owner,
    query,
    focusId,
    settings.showOrphans,
    settings.showTags,
    settings.showUnresolved,
    showSemanticActive,
    settings.colorMode,
    layoutForces,
  ])

  const baseView =
    load.kind === 'ready' && load.core === core && load.scopeKey === scopeKey
      ? load.view
      : undefined
  const groups = useMemo(
    () =>
      props.searches?.map(({ search, resolved }) => ({ search, match: summaryMatcher(resolved) })),
    [props.searches],
  )
  const overview = useMemo(() => {
    const summaries = props.summaries
    if (!baseView || !summaries || !groups) return baseView
    const enabled = groups.flatMap(({ search, match }) => {
      const color = settings.groupColors[search.id]
      return color && match ? [{ color, match }] : []
    })
    if (!enabled.length) return baseView
    return {
      ...baseView,
      notes: baseView.notes.map((node): GraphData['notes'][number] => {
        if (node.kind !== 'note' || node.color === 'focus') return node
        const note = summaries.get(node.id)
        const hit = note && enabled.find((group) => group.match(note))
        return hit ? { ...node, color: `palette:${hit.color}` } : node
      }),
    }
  }, [groups, props.summaries, baseView, settings.groupColors])

  const extended = useGraphRoute(
    core,
    baseView,
    settings.controlsOpen ? route : undefined,
    activeWorkspaceIds,
  )
  const routeView = typeof extended === 'object' && extended.notes.length ? extended : undefined
  const view = routeView ?? overview
  const path = useMemo(
    () =>
      view &&
      settings.controlsOpen &&
      route?.source &&
      route.target &&
      (!route.extended || routeView)
        ? shortestLinkPath(view, route.source, route.target, route.directed)
        : undefined,
    [view, settings.controlsOpen, route, routeView],
  )

  // Freeze the reviewed graph while a successful write removes its missing edge.
  const [repair, setRepair] = useState<{
    core: Core
    scopeKey: string
    view: GraphData
    target?: string
  }>()
  if (repair && (repair.core !== core || repair.scopeKey !== scopeKey || !props.editing))
    setRepair(undefined)
  const canReview = !!props.editing && !!core && !!view?.notes.some((n) => n.kind === 'unresolved')
  const reviewMissing = useCallback(
    (target?: string) => {
      if (core && view && canReview)
        setRepair({ core, scopeKey, view, ...(target ? { target } : {}) })
    },
    [core, scopeKey, view, canReview],
  )
  const handleZoomChange = useCallback((z: number) => {
    setZoomPct(Math.round(z * 100))
  }, [])

  const fitInsets: FitInsets = useMemo(
    () => ({
      top: 64,
      right: settings.controlsOpen ? 260 : 32,
      bottom: 56,
      left: 32,
    }),
    [settings.controlsOpen],
  )

  const handleOpenNode = useCallback(
    (id: string, options?: { newWindow?: boolean; focusOnly?: boolean; source?: LinkSource }) => {
      if (options?.focusOnly) {
        setSettings((prev) => (prev.controlsOpen ? prev : { ...prev, controlsOpen: true }))
        setFocusId((cur) => (cur === id ? undefined : id))
        return
      }
      if (!options?.newWindow) {
        if (core)
          visits.set(core, {
            workspace,
            query,
            focus: focusId,
            viewport: canvasHandle.current?.capture(id),
            route,
          })
        onClose()
      }
      onOpenNote(id, options)
    },
    [core, workspace, query, focusId, route, onOpenNote, onClose, setFocusId],
  )

  const handleSelectTag = useCallback((tagTitle: string) => {
    setQueryDraft(tagTitle)
    setQuery(tagTitle)
  }, [])

  const update = <K extends keyof GlobalGraphSettings>(key: K, value: GlobalGraphSettings[K]) =>
    setSettings((prev) => ({ ...prev, [key]: value }))

  const updateForce = (key: keyof GlobalGraphSettings['forces'], value: number) =>
    setSettings((prev) => ({ ...prev, forces: { ...prev.forces, [key]: value } }))

  const noteCount = useMemo(() => view?.notes.filter((n) => n.kind === 'note').length ?? 0, [view])
  const notesText = view ? countOf(noteCount, locale, 'graph.notesOne', 'graph.notesOther') : ''
  const linksText = view
    ? countOf(view.linkCount, locale, 'graph.linksOne', 'graph.linksOther')
    : ''
  const semanticText =
    view && view.semanticCount > 0
      ? countOf(view.semanticCount, locale, 'graph.semanticOne', 'graph.semanticOther')
      : ''
  const empty = view !== undefined && noteCount === 0
  const pinned = focusId
    ? view?.notes.find((note) => note.id === focusId && note.kind === 'note')
    : undefined

  return (
    <section className="graph-view" aria-label={t('graph.title')} data-devot-part="graph-view">
      {repair && repair.core === core && repair.scopeKey === scopeKey && props.editing && (
        <GraphRepairSheet
          core={repair.core}
          view={repair.view}
          target={repair.target}
          summaries={props.summaries}
          scope={activeWorkspaceIds}
          close={() => setRepair(undefined)}
          onOpen={handleOpenNode}
        />
      )}
      {pair && pair.core === core && pair.scopeKey === scopeKey && props.editing && (
        <GraphLinkSheet
          core={pair.core}
          scope={activeWorkspaceIds}
          from={pair.from}
          to={pair.to}
          close={() => setPair(undefined)}
        />
      )}
      <div className="graph-view-stage" data-loading={load.kind === 'loading' || undefined}>
        <GraphCanvas
          ref={canvasHandle}
          isolated={!!routeView}
          initialViewport={visit?.viewport}
          path={path ?? undefined}
          loadPreview={core ? previewsFor(core) : undefined}
          view={view}
          focus={focusId}
          showArrows={settings.showArrows}
          forces={layoutForces}
          fitInsets={fitInsets}
          ariaLabel={
            view
              ? format(t('graph.label'), { notes: notesText, links: linksText })
              : t('graph.title')
          }
          onOpenNote={handleOpenNode}
          onSelectTag={handleSelectTag}
          onMissing={canReview ? reviewMissing : undefined}
          onZoomChange={handleZoomChange}
        />

        {load.kind === 'loading' ? (
          <p role="status" className="graph-empty pending-text">
            {t('graph.loading')}
          </p>
        ) : load.kind === 'failed' ? (
          <p role="alert" className="graph-empty">
            {t('graph.failed')}
            <button
              type="button"
              className="graph-pill-btn"
              onClick={() => {
                snapshotReadyRef.current = false
                setLoad({ kind: 'loading' })
                retry.current?.()
              }}
            >
              {t('graph.retry')}
            </button>
          </p>
        ) : empty ? (
          <p className="graph-empty">{t('graph.empty')}</p>
        ) : null}

        {/* Floating Liquid Glass Topbar */}
        <div className="graph-topbar" data-tauri-drag-region>
          <div className="graph-topbar-left">
            {sidebarToggle}
            <div className="graph-search-capsule">
              <Icon name="search" size="xs" />
              <input
                ref={searchRef}
                type="text"
                className="graph-search-input"
                value={queryDraft}
                aria-label={t('graph.filterLabel')}
                placeholder={t('graph.filterPlaceholder')}
                onChange={(e) => {
                  if (route?.extended) setRoute(undefined)
                  setQueryDraft(e.target.value)
                }}
              />
              {queryDraft ? (
                <button
                  type="button"
                  className="graph-search-clear"
                  aria-label={t('graph.clearFilter')}
                  onClick={() => {
                    setQueryDraft('')
                    setQuery('')
                    searchRef.current?.focus()
                  }}
                >
                  <Icon name="tag.remove" size="xs" />
                </button>
              ) : null}
            </div>
            {workspaceName ? (
              <button
                type="button"
                className="graph-pill-btn"
                aria-pressed={settings.workspaceOnly}
                onClick={() => update('workspaceOnly', !settings.workspaceOnly)}
              >
                {settings.workspaceOnly ? workspaceName : t('graph.allNotes')}
              </button>
            ) : null}
          </div>

          <div className="graph-topbar-right">
            <button
              type="button"
              className="graph-pill-btn"
              onClick={() => canvasHandle.current?.fit()}
            >
              {t('graph.fit')}
            </button>
            <button
              type="button"
              className="graph-pill-btn"
              aria-expanded={settings.controlsOpen}
              aria-pressed={settings.controlsOpen}
              onClick={() => update('controlsOpen', !settings.controlsOpen)}
            >
              {t('graph.controls')}
            </button>
          </div>
        </div>

        {/* Floating Liquid Glass Controls Drawer */}
        {settings.controlsOpen ? (
          <aside className="graph-drawer" aria-label={t('graph.controls')}>
            {focusId && view ? (
              <section
                className="graph-drawer-section graph-focus-panel"
                aria-label={t('graph.focused')}
              >
                <div className="graph-focus-heading">
                  <span className="graph-drawer-heading">{t('graph.focused')}</span>
                  <button
                    type="button"
                    className="graph-search-clear"
                    aria-label={t('graph.clearFocus')}
                    title={t('graph.clearFocus')}
                    onClick={() => setFocusId(undefined)}
                  >
                    <Icon name="tag.remove" size="xs" />
                  </button>
                </div>
                <strong aria-live="polite">
                  {pinned ? pinned.title || t('note.untitled') : t('graph.focusOutside')}
                </strong>
                {pinned && (
                  <GraphConnections
                    reviewLink={reviewLink}
                    core={core}
                    workspaceBookIds={activeWorkspaceIds}
                    key={pinned.id}
                    compact
                    view={view}
                    noteId={pinned.id}
                    onOpenNote={handleOpenNode}
                  />
                )}
              </section>
            ) : null}
            <div className="graph-drawer-section">
              <div className="graph-drawer-heading">{t('graph.sectionPalette')}</div>
              <div ref={paletteRef} className="segmented graph-palette-seg" role="group">
                {COLOR_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className="segment"
                    aria-pressed={settings.colorMode === mode}
                    onClick={() => update('colorMode', mode)}
                  >
                    {t(
                      mode === 'quiet'
                        ? 'graph.paletteQuiet'
                        : mode === 'book'
                          ? 'graph.paletteBook'
                          : mode === 'status'
                            ? 'graph.paletteStatus'
                            : 'graph.paletteTag',
                    )}
                  </button>
                ))}
              </div>
            </div>

            {!focusId && <p className="graph-focus-hint">{t('graph.focusHint')}</p>}
            {view && (
              <GraphPathPanel
                reviewLink={reviewLink}
                summaries={props.summaries}
                status={
                  typeof extended === 'object' ? (extended.capped ? 'partial' : 'ready') : extended
                }
                core={core}
                workspaceBookIds={activeWorkspaceIds}
                view={view}
                focus={pinned?.id}
                selection={route}
                path={path}
                onChange={setRoute}
                onFit={() => {
                  if (path) canvasHandle.current?.fitPath(path.nodes)
                }}
                onOpen={handleOpenNode}
              />
            )}
            {!route && view && props.summaries && (
              <GraphTimeline canvas={canvasHandle} view={view} summaries={props.summaries} />
            )}
            {groups && groups.length > 0 && (
              <details className="graph-drawer-section graph-groups">
                <summary className="graph-drawer-heading">{t('graph.groups')}</summary>
                {groups.map(({ search, match }) => {
                  const color = settings.groupColors[search.id]
                  return (
                    <div className="graph-toggle-row" key={search.id}>
                      <button
                        className="graph-group-name"
                        type="button"
                        title={search.query}
                        onClick={() => handleSelectTag(search.query)}
                      >
                        {search.name}
                      </button>
                      {match && (
                        <select
                          aria-label={search.name}
                          className={color ? 'tag-color-' + color : undefined}
                          value={color ?? ''}
                          onChange={(e) => {
                            const next = { ...settings.groupColors }
                            const picked = TAG_COLORS.find((c) => c === e.target.value)
                            if (picked) next[search.id] = picked
                            else delete next[search.id]
                            update('groupColors', next)
                          }}
                        >
                          <option value="">{t('graph.noOverride')}</option>
                          {TAG_COLORS.map((c) => (
                            <option key={c} value={c}>
                              {t(`tagColor.${c}`)}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )
                })}
                <div className="graph-drawer-heading">{t('graph.groupsHint')}</div>
              </details>
            )}
            <div className="graph-drawer-section">
              <div className="graph-drawer-heading">{t('graph.sectionLayers')}</div>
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
                <span>{t('graph.layerOrphans')}</span>
                <input
                  type="checkbox"
                  className="graph-switch-input"
                  checked={settings.showOrphans}
                  onChange={(e) => update('showOrphans', e.target.checked)}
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
                <span>{t('graph.layerUnresolved')}</span>
                <input
                  type="checkbox"
                  className="graph-switch-input"
                  checked={settings.showUnresolved}
                  onChange={(e) => update('showUnresolved', e.target.checked)}
                />
                <span className="graph-switch" aria-hidden />
              </label>
              {canReview && (
                <button
                  type="button"
                  className="graph-path-toggle graph-review-missing"
                  onClick={() => reviewMissing()}
                >
                  {t('graph.reviewMissing')}
                </button>
              )}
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

            <div className="graph-drawer-section">
              <div className="graph-drawer-heading">{t('graph.sectionForces')}</div>
              <label className="graph-slider-row">
                <span className="graph-slider-label">
                  <span>{t('graph.forceCenter')}</span>
                  <span>{settings.forces.center.toFixed(1)}×</span>
                </span>
                <input
                  type="range"
                  className="graph-slider"
                  min={0.2}
                  max={2.5}
                  step={0.1}
                  value={settings.forces.center}
                  onChange={(e) => updateForce('center', Number(e.target.value))}
                />
              </label>
              <label className="graph-slider-row">
                <span className="graph-slider-label">
                  <span>{t('graph.forceRepel')}</span>
                  <span>{settings.forces.repel.toFixed(1)}×</span>
                </span>
                <input
                  type="range"
                  className="graph-slider"
                  min={0.4}
                  max={2.5}
                  step={0.1}
                  value={settings.forces.repel}
                  onChange={(e) => updateForce('repel', Number(e.target.value))}
                />
              </label>
              <label className="graph-slider-row">
                <span className="graph-slider-label">
                  <span>{t('graph.forceLink')}</span>
                  <span>{settings.forces.link.toFixed(1)}×</span>
                </span>
                <input
                  type="range"
                  className="graph-slider"
                  min={0.4}
                  max={2.5}
                  step={0.1}
                  value={settings.forces.link}
                  onChange={(e) => updateForce('link', Number(e.target.value))}
                />
              </label>
              <label className="graph-slider-row">
                <span className="graph-slider-label">
                  <span>{t('graph.forceDistance')}</span>
                  <span>{settings.forces.distance}</span>
                </span>
                <input
                  type="range"
                  className="graph-slider"
                  min={32}
                  max={140}
                  step={4}
                  value={settings.forces.distance}
                  onChange={(e) => updateForce('distance', Number(e.target.value))}
                />
              </label>
              <button
                type="button"
                className="graph-reset-btn"
                onClick={() =>
                  setSettings({
                    ...DEFAULT_GLOBAL_SETTINGS,
                    forces: { ...DEFAULT_GLOBAL_SETTINGS.forces },
                  })
                }
              >
                {t('graph.resetDefaults')}
              </button>
            </div>
          </aside>
        ) : null}

        {/* Bottom HUD */}
        <div className="graph-hud">
          <div className="graph-hud-stats">
            {view
              ? [notesText, linksText, ...(semanticText ? [semanticText] : [])].join(
                  t('noteInfo.summarySeparator'),
                )
              : null}
            {view?.capped ? (
              <button
                type="button"
                className="graph-capped"
                onClick={() => {
                  searchRef.current?.focus()
                  searchRef.current?.select()
                }}
              >
                {t('graph.refine')}
              </button>
            ) : null}
          </div>
          <div className="graph-hud-zoom">
            <button
              type="button"
              className="graph-zoom-btn"
              aria-label={t('graph.zoomOut')}
              onClick={() => canvasHandle.current?.zoomBy(1 / ZOOM_STEP)}
            >
              −
            </button>
            <button
              type="button"
              className="graph-zoom-pct"
              aria-label={t('graph.zoomReset')}
              onClick={() => canvasHandle.current?.fit()}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              className="graph-zoom-btn"
              aria-label={t('graph.zoomIn')}
              onClick={() => canvasHandle.current?.zoomBy(ZOOM_STEP)}
            >
              +
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
