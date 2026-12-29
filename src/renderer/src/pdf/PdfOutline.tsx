import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { t, format } from '../i18n'
import type { PdfNote } from '../useImageViewer'
import { pageReferences } from './citations'
import { isImeKey } from '../ime'
import { chapterPage, chapters, type OutlineDocument } from './outline'

const PAGE = 60
const normalized = (s: string) => s.normalize('NFKC').trim().toLowerCase()

type Chapter = ReturnType<typeof chapters>['items'][number] & { query?: string | undefined }
type Contents = { items: Chapter[]; partial: boolean; unavailable: boolean }
export function PdfOutline({
  id,
  note,
  doc,
  page,
  go,
  onQuote,
}: {
  id?: string | undefined
  note?: PdfNote | undefined
  doc: OutlineDocument
  page: number
  onQuote?: (page: number, query: string) => void
  go: (n: number) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const visit = useMemo(() => ({ doc, page }), [doc, page])
  const pending = useRef<object | undefined>(undefined)
  const [results, setResults] = useState<Contents>()
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [result, setJump] = useState<
    { chapter: number; page: number } | { status: 'pending' | 'failed'; visit: typeof visit }
  >()
  const jump =
    result &&
    ('status' in result
      ? result.visit === visit
        ? result.status
        : undefined
      : result.page === page
        ? result.chapter
        : undefined)
  const choices = useMemo(() => {
    const query = normalized(filter)
    const items = results?.items ?? []
    return query ? items.filter((item) => normalized(item.title).includes(query)) : items
  }, [filter, results])
  useLayoutEffect(() => {
    field.current?.focus()
  }, [])
  useLayoutEffect(() => {
    pending.current = visit
    return () => {
      pending.current = undefined
    }
  }, [visit])
  useEffect(() => {
    let alive = true
    void doc
      .getOutline()
      .then(chapters)
      .catch(() => null)
      .then((index) => {
        if (!alive) return
        const body = note?.read()
        const cited =
          body && id ? pageReferences(body, id, doc.numPages) : { items: [], partial: false }
        const references = cited.items.map(({ page: target, label, query }) => ({
          query,
          title: format(t('pdf.inNote'), { page: String(target), label }),
          dest: [target - 1],
          depth: 0,
        }))
        setResults({
          items: [...references, ...(index?.items ?? [])],
          partial: cited.partial || !!index?.partial,
          unavailable: !index,
        })
      })
    return () => {
      alive = false
    }
  }, [doc, id, note])
  const open = (chapter: (typeof choices)[number]) => {
    const request = {}
    pending.current = request
    setJump({ visit, status: 'pending' })
    void chapterPage(doc, chapter.dest)
      .catch(() => undefined)
      .then((number) => {
        if (request !== pending.current) return
        if (!number) {
          setJump({ visit, status: 'failed' })
          return
        }
        setJump({ page: number, chapter: results!.items.indexOf(chapter) })
        if (chapter.query && onQuote) onQuote(number, chapter.query)
        else go(number)
      })
  }
  return (
    <aside className="pdf-reader pdf-outline" aria-label={t('pdf.outline')}>
      <input
        ref={field}
        type="search"
        aria-label={t('pdf.filterChapters')}
        placeholder={t('pdf.filterChapters')}
        value={filter}
        maxLength={256}
        onChange={(e) => {
          pending.current = undefined
          setJump(undefined)
          setLimit(PAGE)
          setFilter(e.target.value)
        }}
        onKeyDown={(e) => {
          if (isImeKey(e.nativeEvent)) return
          if (e.key === 'Enter' && choices[0]) {
            e.preventDefault()
            open(choices[0])
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('li button')?.focus()
          }
        }}
      />
      <div role="status" className="pdf-status">
        {results === undefined
          ? t('pasteFormat.loading')
          : results.unavailable
            ? t('pdf.outlineFailed')
            : !results.items.length
              ? t('pdf.noChapters')
              : !choices.length
                ? t('pdf.noChapterMatch')
                : jump === 'failed'
                  ? t('pdf.destinationFailed')
                  : jump === 'pending'
                    ? t('pasteFormat.loading')
                    : results.partial
                      ? t('pdf.partialChapters')
                      : null}
      </div>
      <ul
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          const buttons = [...e.currentTarget.querySelectorAll('button')]
          const at = buttons.findIndex((b) => b === e.target)
          if (e.key === 'ArrowUp' && at === 0) field.current?.focus()
          else buttons[at + (e.key === 'ArrowUp' ? -1 : 1)]?.focus()
        }}
      >
        {choices.slice(0, limit).map((item, i) => (
          <li key={i}>
            <button
              type="button"
              data-depth={item.depth}
              dir="auto"
              aria-current={
                typeof jump === 'number' && results?.items[jump] === item ? 'page' : undefined
              }
              onClick={() => open(item)}
            >
              {item.title}
            </button>
          </li>
        ))}
        {choices.length > limit && (
          <li>
            <button
              type="button"
              onClick={(e) => {
                const list = e.currentTarget.closest('ul')
                setLimit((n) => n + PAGE)
                requestAnimationFrame(() => {
                  if (list?.isConnected && document.activeElement === document.body)
                    list.querySelectorAll('button')[limit]?.focus()
                })
              }}
            >
              {t('note.more')}
            </button>
          </li>
        )}
      </ul>
    </aside>
  )
}
