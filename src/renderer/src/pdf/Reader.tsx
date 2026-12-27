import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { format, t } from '../i18n'
import { isImeKey } from '../ime'
import { Icon } from '../icons/Icon'
import {
  findMatch,
  MAX_QUERY_CHARS,
  normalizedQuery,
  pageMatches,
  type PageContent,
  type PageMatch,
} from './text'

interface ReaderProps {
  quotes?: (() => Map<number, string[]>) | undefined
  scan?: ((n: number) => Promise<PageContent>) | undefined
  initialQuery?: string | undefined
  read: (n: number) => Promise<PageContent>
  page: number
  total: number
  go: (page: number) => void
  copy: (selection: string) => void
  append?: ((selection: string) => boolean) | undefined
}

function marked(text: string, query: string, matches: number[], index: number | null) {
  if (!matches.length) return text
  // Very common single letters should not inflate the DOM with thousands of marks.
  const first = Math.max(0, (index ?? 0) - 80)
  const last = Math.min(first + 200, matches.length)
  const parts: ReactNode[] = []
  let cursor = 0
  for (let i = first; i < last; i++) {
    const start = matches[i]!
    const end = start + query.length
    if (start > cursor) parts.push(text.slice(cursor, start))
    parts.push(
      <mark key={start} data-current={index === i || undefined}>
        {text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  parts.push(text.slice(cursor))
  return parts
}

function excerpt(element: HTMLElement | null) {
  const selection = document.getSelection()
  if (
    !element ||
    !selection ||
    selection.isCollapsed ||
    !element.contains(selection.anchorNode) ||
    !element.contains(selection.focusNode)
  )
    return ''
  return selection.toString().trim()
}

// A quote may appear several times. Leave ambiguous matches to Find.
function cited(text: string, quotes: readonly string[] | undefined) {
  if (!text || !quotes?.length) return text
  const flat = text.replaceAll('\n', ' ')
  const hits: { start: number; end: number }[] = []
  for (const quote of quotes) {
    const q = normalizedQuery(quote)
    if (!q) continue
    const start = flat.indexOf(q)
    if (start >= 0 && flat.indexOf(q, start + 1) < 0) hits.push({ start, end: start + q.length })
  }
  if (!hits.length) return text
  hits.sort((a, b) => a.start - b.start)
  const merged: typeof hits = []
  for (const hit of hits) {
    const last = merged.at(-1)
    if (last && last.end > hit.start) last.end = Math.max(last.end, hit.end)
    else merged.push(hit)
  }
  const parts: ReactNode[] = []
  let at = 0
  for (const { start, end } of merged) {
    if (start > at) parts.push(text.slice(at, start))
    parts.push(
      <mark key={start} data-cited title={t('pdf.cited')}>
        {text.slice(start, end)}
      </mark>,
    )
    at = end
  }
  parts.push(text.slice(at))
  return parts
}

export function Reader({
  quotes,
  scan,
  initialQuery,
  read,
  page,
  total,
  go,
  copy,
  append,
}: ReaderProps) {
  const field = useRef<HTMLInputElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [loaded, setLoaded] = useState<{ page: number; content: PageContent | null }>()
  const [value, setValue] = useState(initialQuery ?? '')
  const [search, setSearch] = useState<{ page: number; query: string; hit: PageMatch | null }>()
  const visit = useMemo(() => ({ page, read }), [page, read])
  const [recognition, setRecognition] = useState<{
    visit: typeof visit
    state: 'busy' | 'failed'
  }>()
  const scanning = recognition?.visit === visit ? recognition.state : undefined
  const currentVisit = useRef(visit)
  useLayoutEffect(() => {
    currentVisit.current = visit
  }, [visit])
  const [selected, setSelected] = useState(false)
  const [saved, setSaved] = useState<{ page: number; ok: boolean }>()
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(undefined), 2400)
    return () => clearTimeout(timer)
  }, [saved])
  // A page change cancels the previous search, even if the user comes back.
  if (search && search.page !== page) setSearch(undefined)
  const query = normalizedQuery(value)
  const content = loaded?.page === page ? loaded.content : undefined
  const text = content?.text ?? ''
  const active = search?.page === page && search.query === query ? search.hit : undefined
  const matches = useMemo(() => pageMatches(text, query), [text, query])
  const index =
    active?.index ??
    (initialQuery && query === normalizedQuery(initialQuery) && matches.length ? 0 : null)
  const [passages, setPassages] = useState(() => quotes?.())
  const shown = useMemo(
    () => (query ? marked(text, query, matches, index) : cited(text, passages?.get(page))),
    [text, query, matches, index, page, passages],
  )
  useLayoutEffect(() => {
    field.current?.focus()
  }, [])
  useEffect(() => {
    let current = true
    const loadedPage = (result: PageContent | null) => {
      if (current) setLoaded({ page, content: result })
    }
    void read(page).then(loadedPage, () => loadedPage(null))
    return () => {
      current = false
      pending.current?.abort()
    }
  }, [read, page])
  useEffect(() => {
    const changed = () => setSelected(Boolean(excerpt(transcript.current)))
    document.addEventListener('selectionchange', changed)
    return () => document.removeEventListener('selectionchange', changed)
  }, [])
  useLayoutEffect(() => {
    const area = transcript.current
    if (!area || !shown || !query) return
    const hit =
      area.querySelector<HTMLElement>('mark[data-current]') ??
      area.querySelector<HTMLElement>('mark')
    if (hit) hit.scrollIntoView({ block: 'center' })
    else area.scrollTop = 0
  }, [shown, query])
  function recognize() {
    if (!scan || scanning === 'busy') return
    pending.current?.abort()
    setSearch(undefined)
    setRecognition({ visit, state: 'busy' })
    void scan(page).then(
      (result) => {
        if (currentVisit.current !== visit) return
        pending.current?.abort()
        setSearch(undefined)
        setRecognition(undefined)
        setLoaded({ page, content: result })
        field.current?.focus()
      },
      () => {
        if (currentVisit.current === visit) setRecognition({ visit, state: 'failed' })
      },
    )
  }
  function move(step: 1 | -1) {
    if (!query || active === null || scanning === 'busy') return
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setSearch({ page, query, hit: null })
    void findMatch(read, total, query, page, index, step, controller.signal).then((hit) => {
      if (!hit || controller.signal.aborted) return
      const next = hit.page ?? page
      setSearch({ page: next, query, hit })
      if (next !== page) go(next)
    })
  }
  const status =
    active === null
      ? t('pdf.searching')
      : active && !('page' in active)
        ? active.partial
          ? t('pdf.incomplete')
          : t('find.none')
        : matches.length
          ? format(t('pdf.position'), {
              current: String((index ?? 0) + 1),
              total: String(matches.length),
            })
          : query
            ? t('pdf.searchNext')
            : t('pdf.selectHint')
  return (
    <aside className="pdf-reader" aria-label={t('pdf.read')}>
      <div className="find-row" role="search">
        <input
          ref={field}
          className="find-field"
          aria-label={t('pdf.find')}
          placeholder={t('pdf.find')}
          spellCheck={false}
          autoComplete="off"
          maxLength={MAX_QUERY_CHARS}
          value={value}
          onChange={(e) => {
            pending.current?.abort()
            setSearch(undefined)
            setValue(e.currentTarget.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeKey(e.nativeEvent)) {
              e.preventDefault()
              move(e.shiftKey ? -1 : 1)
            }
          }}
        />
        <button
          type="button"
          className="button"
          disabled={!query || active === null || scanning === 'busy'}
          aria-label={t('find.previous')}
          onClick={() => move(-1)}
        >
          <Icon name="find.previous" size="sm" />
        </button>
        <button
          type="button"
          className="button"
          disabled={!query || active === null || scanning === 'busy'}
          aria-label={t('find.next')}
          onClick={() => move(1)}
        >
          <Icon name="find.next" size="sm" />
        </button>
      </div>
      {(scanning || query || text) && (
        <span role="status" className="pdf-status">
          {scanning === 'busy'
            ? t('pdf.scanning')
            : scanning === 'failed'
              ? t('pdf.scanFailed')
              : status}
        </span>
      )}
      {content?.recognized && (
        <span className="pdf-status" role="status">
          {t(text ? 'pdf.scanned' : 'pdf.scanBlank')}
        </span>
      )}
      {content?.partial && <span className="pdf-status">{t('pdf.truncated')}</span>}
      {text ? (
        <div ref={transcript} key={page} className="pdf-transcript" tabIndex={0} dir="auto">
          {shown}
        </div>
      ) : content?.recognized ? null : (
        <p className="pdf-status">
          {content === undefined
            ? t('pasteFormat.loading')
            : content === null
              ? t('pdf.textFailed')
              : t('pdf.noText')}
        </p>
      )}
      {scan && content !== undefined && !text && !content?.recognized && (
        <button
          type="button"
          className="button pdf-recognize"
          disabled={scanning === 'busy'}
          onClick={recognize}
        >
          {t('pdf.scan')}
        </button>
      )}
      {!!text && (
        <div className="pdf-quote-actions">
          {saved?.page === page && (
            <span role="status" className="pdf-status">
              {t(saved.ok ? 'pdf.added' : 'pdf.addFailed')}
            </span>
          )}
          {append && (
            <button
              type="button"
              className="button pdf-append"
              disabled={!selected || !text}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const quote = excerpt(transcript.current)
                if (!quote) return
                const ok = append(quote)
                setSaved({ page, ok })
                if (ok) {
                  document.getSelection()?.removeAllRanges()
                  setSelected(false)
                  setPassages(quotes?.())
                }
              }}
            >
              {t('pdf.append')}
            </button>
          )}
          <button
            type="button"
            className="button pdf-quote"
            disabled={!selected || !text}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const quote = excerpt(transcript.current)
              if (quote) copy(quote)
            }}
          >
            {t('pdf.copyQuote')}
          </button>
        </div>
      )}
    </aside>
  )
}
