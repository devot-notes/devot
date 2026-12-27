import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { GraphView } from '../../../core/graph'
import type { NoteSummary } from '../../../core/storage'
import { Chevron } from '../Chevron'
import { countOf, exactDate } from '../format'
import { currentLocale, t } from '../i18n'
import { motionReduced } from '../motionPreference'
import type { GraphCanvasHandle } from './GraphCanvas'

interface Props {
  canvas: RefObject<GraphCanvasHandle | null>
  view: GraphView
  summaries: ReadonlyMap<string, NoteSummary>
}

type Field = 'createdAt' | 'updatedAt'

// Group identical timestamps. Importing a folder can give many notes one date.
function events({ view, summaries }: Props, field: Field) {
  const byTime = new Map<number, string[]>()
  for (const node of view.notes) {
    if (node.kind !== 'note') continue
    const time = summaries.get(node.id)?.[field]
    if (time === undefined || !Number.isFinite(new Date(time).getTime())) continue
    const ids = byTime.get(time) ?? []
    ids.push(node.id)
    byTime.set(time, ids)
  }
  return [...byTime].sort(([a], [b]) => a - b)
}

function Scrubber({ view, canvas, summaries }: Props) {
  const [field, setField] = useState<Field>('createdAt')
  const ticks = useMemo(
    () => events({ view, canvas, summaries }, field),
    [view, canvas, summaries, field],
  )
  const last = ticks.length - 1
  const [tick, setTick] = useState<number>()
  const at = Math.min(last, tick ?? last)
  const [running, setRunning] = useState(false)
  const playing = running && at < last
  const mask = useMemo(() => {
    const visible = new Set<string>()
    for (let i = 0; i <= at; i++) for (const id of ticks[i]![1]) visible.add(id)
    return visible
  }, [at, ticks])
  useLayoutEffect(() => {
    canvas.current?.timeline(mask.size ? mask : undefined)
  }, [mask, canvas])
  useLayoutEffect(() => {
    const handle = canvas.current
    return () => handle?.timeline(undefined)
  }, [canvas])
  useEffect(() => {
    if (!playing) return
    const stop = () => setRunning(false)
    const next = Math.min(last, at + Math.ceil(last / 72))
    const timer = window.setTimeout(
      () => {
        if (motionReduced() || document.hidden) return stop()
        setTick(next)
        if (next === last) stop()
      },
      last < 16 ? 480 : 150,
    )
    document.addEventListener('visibilitychange', stop)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', stop)
    }
  }, [at, last, playing])
  const locale = currentLocale()
  const label =
    at >= 0
      ? exactDate(ticks[at]![0], locale) +
        ' · ' +
        countOf(mask.size, locale, 'graph.notesOne', 'graph.notesOther')
      : t('graph.timeEmpty')
  return (
    <>
      <div className="graph-path-row">
        <select
          aria-label={t('graph.timeBy')}
          className="graph-time-mode"
          value={field}
          onChange={(e) => {
            setField(e.target.value === 'updatedAt' ? 'updatedAt' : 'createdAt')
            setTick(undefined)
            setRunning(false)
          }}
        >
          <option value="createdAt">{t('sort.chip.created-desc')}</option>
          <option value="updatedAt">{t('sort.chip.updated-desc')}</option>
        </select>
        {last > 0 && !motionReduced() && (
          <button
            type="button"
            className="graph-time-play"
            onClick={() => {
              if (!playing && at === last) setTick(0)
              setRunning(!playing)
            }}
          >
            {t(playing ? 'graph.timePause' : 'graph.timePlay')}
          </button>
        )}
      </div>
      <label className="graph-slider-row">
        <span>{label}</span>
        <input
          type="range"
          min={0}
          max={Math.max(last, 0)}
          value={Math.max(at, 0)}
          disabled={last <= 0}
          aria-label={t('graph.timeline')}
          aria-valuetext={label}
          onChange={(e) => {
            setRunning(false)
            setTick(Number(e.target.value))
          }}
        />
      </label>
      <p>{t('graph.timeHint')}</p>
    </>
  )
}

export function GraphTimeline(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <div className="graph-drawer-section graph-path graph-groups graph-timeline">
      <button
        type="button"
        className="graph-path-toggle graph-time-toggle graph-drawer-heading"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{t('graph.timeline')}</span>
        <Chevron closed="right" open={open} />
      </button>
      {open && <Scrubber {...props} />}
    </div>
  )
}
