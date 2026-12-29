import type { NoteSummary } from '../../../core/storage'
import { TEMPLATES_BOOK_ID } from '../../../core/templatesBook'
import { useLinkInspection, type OpenGraphNote, type InspectionProps } from './LinkInspection'
import { useEffect, useEffectEvent, useId, useMemo, useState } from 'react'
import { quoteSearchPhrase } from '../../../core/search'
import type { Core } from '../core-client'
import type { GraphView } from '../../../core/graph'
import { Chevron } from '../Chevron'
import { countOf } from '../format'
import { currentLocale, t } from '../i18n'
import { isImeKey } from '../ime'
import { pathMarkdown, type LinkPath } from './linkPath'
import { CopyTextButton } from '../CopyTextButton'
import './graphPath.css'

export interface PathSelection {
  source: string | undefined
  target: string | undefined
  extended?: boolean
  directed: boolean
}

const PAGE = 6
interface Choice {
  id: string
  title: string
  search: string
}

function rankedChoices(choices: readonly Choice[], exclude: string | undefined, term: string) {
  const exact: Choice[] = []
  const prefix: Choice[] = []
  const contains: Choice[] = []
  const ids: Choice[] = []
  for (const note of choices) {
    if (note.id === exclude) continue
    if (note.search === term || note.id === term) exact.push(note)
    else if (note.search.startsWith(term)) prefix.push(note)
    else if (note.search.includes(term)) contains.push(note)
    else if (note.id.includes(term)) ids.push(note)
  }
  return exact.concat(prefix, contains, ids)
}

export function Endpoint({
  label,
  choices,
  selected,
  exclude,
  choose,
  request,
  onEdit,
}: {
  onEdit?: () => void
  request?: (page: { ids: string[]; term: string }) => void
  label: string
  choices: readonly Choice[]
  selected: string | undefined
  exclude: string | undefined
  choose: (id: string) => void
}) {
  const list = useId()
  const [query, setQuery] = useState<string>()
  const [active, setActive] = useState<string>()
  const open = query !== undefined
  const term = query?.trim().normalize('NFKC').toLowerCase() ?? ''
  const choicesHere = useMemo(
    () => (open ? rankedChoices(choices, exclude, term) : []),
    [open, choices, exclude, term],
  )
  // Keep the explicitly highlighted note when a background edit reorders the list.
  const current = active === undefined ? 0 : choicesHere.findIndex((n) => n.id === active)
  const setCursor = (index: number) => setActive(choicesHere[index]?.id)
  const first = Math.floor(Math.max(0, current) / PAGE) * PAGE
  const page = useMemo(() => choicesHere.slice(first, first + PAGE), [choicesHere, first])
  const visible = page.map((n) => n.id).join(',')
  useEffect(() => {
    if (request && open) request({ term, ids: visible ? visible.split(',') : [] })
  }, [request, visible, term, open])
  const begin = () => {
    setActive(undefined)
    setQuery('')
  }
  const finish = (id: string) => {
    choose(id)
    setQuery(undefined)
  }
  const chosen = choices.find((n) => n.id === selected)
  return (
    <div className="graph-endpoint">
      <label>
        <span className="graph-drawer-heading">{label}</span>
        <input
          type="search"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={list}
          aria-activedescendant={choicesHere[current] ? list + '-' + current : undefined}
          value={query ?? chosen?.title ?? ''}
          placeholder={chosen?.title || t('graph.findNote')}
          onFocus={begin}
          onClick={() => {
            if (!open) begin()
          }}
          onChange={(event) => {
            onEdit?.()
            setQuery(event.target.value)
            setActive(undefined)
          }}
          onBlur={() => setQuery(undefined)}
          onKeyDown={(event) => {
            if (
              isImeKey(event.nativeEvent) ||
              event.metaKey ||
              event.altKey ||
              event.ctrlKey ||
              event.shiftKey
            )
              return
            if (event.key === 'Escape' && open) {
              event.preventDefault()
              event.stopPropagation()
              setQuery(undefined)
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              if (!open) begin()
              else if (current < 0)
                setCursor(event.key === 'ArrowDown' ? 0 : choicesHere.length - 1)
              else if (choicesHere.length)
                setCursor(
                  (current + (event.key === 'ArrowDown' ? 1 : -1) + choicesHere.length) %
                    choicesHere.length,
                )
            } else if (
              (event.key === 'PageDown' || event.key === 'PageUp') &&
              open &&
              choicesHere.length
            ) {
              event.preventDefault()
              setCursor(
                event.key === 'PageDown'
                  ? Math.min(choicesHere.length - 1, current + PAGE)
                  : Math.max(0, current - PAGE),
              )
            } else if (event.key === 'Enter' && choicesHere[current]) {
              event.preventDefault()
              finish(choicesHere[current].id)
            }
          }}
        />
      </label>
      {open && (
        <>
          <ul role="listbox" aria-label={label} id={list}>
            {page.map((note, i) => (
              <li
                key={note.id}
                id={list + '-' + (first + i)}
                role="option"
                aria-setsize={choicesHere.length}
                aria-posinset={first + i + 1}
                aria-selected={first + i === current}
                title={note.title}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => finish(note.id)}
              >
                {note.title}
              </li>
            ))}
          </ul>
          {!choicesHere.length && <p role="status">{t('graph.pathNoNotes')}</p>}
          {choicesHere.length > PAGE && (
            <div className="graph-path-row">
              <button
                type="button"
                tabIndex={-1}
                disabled={!first}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCursor(first - PAGE)}
              >
                {t('command.back')}
              </button>
              <span>
                {first + 1}–{Math.min(first + PAGE, choicesHere.length)} / {choicesHere.length}
              </span>
              <button
                type="button"
                tabIndex={-1}
                disabled={first + PAGE >= choicesHere.length}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCursor(first + PAGE)}
              >
                {t('command.forward')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function useNoteChoices(
  core: Core | undefined,
  open: boolean,
  base: GraphView['notes'] | undefined,
  library: ReadonlyMap<string, NoteSummary> | undefined,
  workspaceBookIds: readonly string[] | undefined,
  priority?: string,
) {
  const raw = useMemo(() => {
    if (!open) return []
    const scope = workspaceBookIds && new Set(workspaceBookIds)
    const notes = library
      ? [...library.values()].filter(
          (n) =>
            n.bookId !== TEMPLATES_BOOK_ID &&
            (!scope || (n.bookId !== null && scope.has(n.bookId))),
        )
      : (base?.filter((n) => n.kind === 'note') ?? [])
    return notes
  }, [open, base, library, workspaceBookIds])
  const blank = useMemo(() => new Set(raw.filter((n) => !n.title).map((n) => n.id)), [raw])
  const [cache, setCache] = useState(() => ({ blank, names: new Map<string, string>() }))
  if (cache.blank !== blank) setCache({ blank, names: new Map() })
  const names = cache.names
  const [page, request] = useState<{ term: string; ids: string[] }>({ term: '', ids: [] })
  const read = useEffectEvent((ids: string[]) => {
    if (!core || !open) return
    const wanted = ids.filter((id) => blank.has(id) && !names.has(id)).slice(0, PAGE * 2)
    if (!wanted.length) return
    void core
      .headlines(wanted)
      .then((found) =>
        setCache((prev) => {
          if (prev.blank !== blank) return prev
          const next = new Map(prev.names)
          for (const id of wanted) next.set(id, found[id] ?? '')
          return { blank, names: next }
        }),
      )
      .catch(() => {})
  })
  useEffect(() => {
    if (!core || !blank.size || !open) return
    // Only label visible rows and a small initial page. Use indexed search
    // for names further down instead of scanning every untitled document.
    const initial: string[] = priority && blank.has(priority) ? [priority] : []
    for (const id of blank) {
      initial.push(id)
      if (initial.length === PAGE * 2) break
    }
    read([...new Set([...page.ids, ...initial])])
  }, [core, blank, page, open, priority])
  useEffect(() => {
    if (!core || !open || page.term.length < 2 || blank.size <= PAGE * 2) return
    let alive = true
    const timer = window.setTimeout(() => {
      void core
        .search(quoteSearchPhrase(page.term), undefined, { flush: false })
        .then(({ found }) => (alive ? read(found.map((n) => n.id)) : undefined))
        .catch(() => {})
    }, 150)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [core, blank, page.term, open])
  const choices = useMemo(() => {
    const notes = names.size
      ? raw.map((n) => ({ id: n.id, title: n.title || names.get(n.id) || '' }))
      : raw
    const counts = new Map<string, number>()
    for (const n of notes) counts.set(n.title, (counts.get(n.title) ?? 0) + 1)
    const list = notes.map(({ id, title }) => {
      const display = title || t('note.untitled')
      return {
        id,
        title: counts.get(title)! > 1 ? display + ' · ' + id.slice(-6) : display,
        search: display.normalize('NFKC').toLowerCase(),
      }
    })
    return library ? list : list.sort((a, b) => a.title.localeCompare(b.title))
  }, [raw, library, names])
  return { choices, request, names }
}

export function GraphPathPanel({
  reviewLink,
  core,
  workspaceBookIds,
  summaries,
  status,
  view,
  focus,
  selection,
  path,
  onChange,
  onFit,
  onOpen,
}: {
  summaries?: ReadonlyMap<string, NoteSummary> | undefined
  status?: 'partial' | 'failed' | 'ready' | 'pending' | undefined
  view: GraphView
  focus: string | undefined
  selection: PathSelection | undefined
  path: LinkPath | null | undefined
  onChange: (selection: PathSelection | undefined) => void
  onFit: () => void
  onOpen: OpenGraphNote
} & InspectionProps) {
  const inspect = useLinkInspection(view, { core, workspaceBookIds }, onOpen)
  const open = selection !== undefined
  const untitled = t('note.untitled')
  const markdown = useMemo(
    () => (path ? pathMarkdown(view.notes, path, untitled) : undefined),
    [view.notes, path, untitled],
  )
  const steps = path ? [...path.edges] : []
  const [limit, setLimit] = useState(24)
  const extended = selection?.extended === true
  const base = extended ? undefined : view.notes
  const library = extended ? summaries : undefined
  const { choices, request } = useNoteChoices(core, open, base, library, workspaceBookIds)
  const update = (next: PathSelection | undefined) => {
    setLimit(24)
    onChange(next)
  }
  return (
    <section className="graph-drawer-section graph-path">
      <button
        type="button"
        className="graph-path-toggle graph-drawer-heading"
        aria-expanded={open}
        onClick={() =>
          update(open ? undefined : { source: focus, target: undefined, directed: false })
        }
      >
        {t('graph.pathTitle')}
        <Chevron open={open} closed="right" />
      </button>
      {selection && (
        <>
          {summaries && (
            <label className="graph-toggle-row">
              <span>{t('graph.beyond')}</span>
              <input
                type="checkbox"
                className="graph-switch-input"
                aria-label={t('graph.beyond')}
                checked={extended}
                onChange={(e) => update({ ...selection, extended: e.target.checked })}
              />
              <span className="graph-switch" aria-hidden />
            </label>
          )}
          <p>{t(extended ? 'graph.beyondHint' : 'graph.pathScope')}</p>
          <Endpoint
            request={request}
            label={t('graph.pathStart')}
            choices={choices}
            selected={selection.source}
            exclude={selection.target}
            choose={(source) => update({ ...selection, source })}
          />
          <Endpoint
            request={request}
            label={t('graph.pathEnd')}
            choices={choices}
            selected={selection.target}
            exclude={selection.source}
            choose={(target) => update({ ...selection, target })}
          />
          <label className="graph-toggle-row">
            <span>{t('graph.pathDirected')}</span>
            <input
              type="checkbox"
              className="graph-switch-input"
              checked={selection.directed}
              onChange={(e) => update({ ...selection, directed: e.target.checked })}
            />
            <span className="graph-switch" aria-hidden />
          </label>
          {selection.source && selection.target && (
            <div className="graph-path-results">
              <div className="graph-path-row">
                <button
                  type="button"
                  onClick={() =>
                    update({ ...selection, source: selection.target, target: selection.source })
                  }
                >
                  {t('graph.pathSwap')}
                </button>
                {path && (
                  <button type="button" onClick={onFit}>
                    {t('graph.pathFit')}
                  </button>
                )}
              </div>
              {reviewLink && (
                <button
                  className="graph-link-review"
                  type="button"
                  onClick={() => reviewLink(selection.source!, selection.target!)}
                >
                  {t('graph.reviewLink')}
                </button>
              )}
              {markdown && (
                <CopyTextButton
                  label={t('graph.copyPath')}
                  text={markdown}
                  warning="W_GRAPH_PATH_COPY_FAILED"
                />
              )}
              <p role="status">
                {path ? (
                  countOf(path.edges.size, currentLocale(), 'graph.linksOne', 'graph.linksOther')
                ) : extended ? (
                  status === 'pending' ? (
                    t('graph.loading')
                  ) : status === 'failed' ? (
                    <button type="button" onClick={() => update({ ...selection })}>
                      {t('graph.retry')}
                    </button>
                  ) : status === 'partial' ? (
                    t('graph.routeLimit')
                  ) : (
                    t('graph.routeNone')
                  )
                ) : path === null ? (
                  t('graph.pathMissing')
                ) : (
                  t('graph.pathOutside')
                )}
              </p>
              {path && (
                <ol>
                  {[...path.nodes].slice(0, limit).map((i, hop) => {
                    const n = view.notes[i]!
                    const edge = steps[hop - 1]
                    const citation =
                      edge &&
                      inspect(
                        view.notes[edge.source]!,
                        view.notes[edge.target]!,
                        edge.bidirectional,
                      )
                    return (
                      <li key={n.id}>
                        <div className="graph-path-step">
                          <button
                            type="button"
                            title={n.title || t('note.untitled')}
                            onClick={(event) => onOpen(n.id, { newWindow: event.shiftKey })}
                          >
                            {n.title || t('note.untitled')}
                          </button>
                          {edge && (
                            <span className="graph-path-direction">
                              {t(
                                edge.bidirectional
                                  ? 'graph.dirBoth'
                                  : edge.target === i
                                    ? 'graph.dirOutgoing'
                                    : 'graph.dirIncoming',
                              )}
                            </span>
                          )}
                          {citation?.toggle}
                        </div>
                        {citation?.detail}
                      </li>
                    )
                  })}
                </ol>
              )}
              {path && limit < path.nodes.size && (
                <button type="button" onClick={() => setLimit((n) => n + 24)}>
                  {t('note.more')}
                </button>
              )}
            </div>
          )}
          {extended
            ? path && status === 'partial' && <p>{t('graph.routeLimit')}</p>
            : view.capped && <p>{t('graph.pathPartial')}</p>}
        </>
      )}
    </section>
  )
}
