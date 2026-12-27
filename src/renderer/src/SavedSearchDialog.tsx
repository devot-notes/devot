import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type { BookNode } from '../../core/books'
import type { TagRecord } from '../../core/storage'
import { MAX_SAVED_SEARCH_NAME_CHARS, MAX_SAVED_SEARCH_QUERY_CHARS } from '../../core/savedSearches'
import { charCount, trimWhitespace } from '../../core/text'
import { currentLocale, format, t } from './i18n'
import { listCaption } from './format'
import { isImeKey } from './ime'
import type { ListLayout } from './lastState'
import { Select } from './Select'
import { useNameLimit } from './nameLimit'
import { useModalDialog } from './modalDialog'
import { latestOnly } from './preview/latest'
import { SavedSearchCondition } from './SavedSearchCondition'
import './savedSearch.css'

interface Matches {
  count: number
  capped: boolean
}

export type SearchPreview = (query: string) => Promise<Matches>
const PREVIEW_DELAY_MS = 200

function MatchCount({
  query,
  preview,
  workspace,
}: {
  query: string
  preview: SearchPreview
  workspace: string | undefined
}) {
  const [answer, setAnswer] = useState<{
    query: string
    preview: SearchPreview
    matches?: Matches
  }>()
  const run = useMemo(
    () =>
      latestOnly(
        async ({ text, signal }: { text: string; signal: AbortSignal }) => {
          if (signal.aborted) return
          try {
            const matches = await preview(text)
            if (!signal.aborted) setAnswer({ query: text, preview, matches })
          } catch {
            if (!signal.aborted) setAnswer({ query: text, preview })
          }
        },
        () => {},
      ),
    [preview],
  )
  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    const timer = setTimeout(
      () => run({ text: query, signal: controller.signal }),
      PREVIEW_DELAY_MS,
    )
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [query, run])
  if (!query) return null
  const scope = workspace ? format(t('search.in'), { view: workspace }) : undefined
  const busy = !answer || answer.preview !== preview || answer.query !== query
  return (
    <span role="status" aria-busy={busy}>
      {busy
        ? t('search.rule.checking')
        : answer.matches
          ? listCaption(answer.matches.count, scope, currentLocale(), answer.matches.capped)
          : t('search.rule.failed')}
    </span>
  )
}

/** Save Search (a new row) or Edit Saved Search: a name and the query it runs. */
export function SavedSearchDialog(props: {
  editing: boolean
  tags: readonly TagRecord[]
  bookTree: readonly BookNode[]
  preview?: SearchPreview | undefined
  workspace?: string | undefined
  name: string
  query: string
  layout: ListLayout
  onSave: (change: { name: string; query: string; layout: ListLayout }) => void
  onCancel: () => void
}) {
  const dialog = useModalDialog({ onCancel: props.onCancel })
  const [layout, setLayout] = useState(props.layout)
  const [name, setName] = useState(props.name)
  const [query, setQuery] = useState(props.query)
  const [before, setBefore] = useState<string[]>([])
  const nameLimit = useNameLimit(name, MAX_SAVED_SEARCH_NAME_CHARS, setName)
  const queryLimit = useNameLimit(query, MAX_SAVED_SEARCH_QUERY_CHARS, (next) => {
    setBefore([])
    setQuery(next)
  })

  const cleanName = trimWhitespace(name)
  const cleanQuery = trimWhitespace(query)
  const ready =
    cleanName !== '' &&
    cleanQuery !== '' &&
    charCount(cleanName) <= MAX_SAVED_SEARCH_NAME_CHARS &&
    charCount(cleanQuery) <= MAX_SAVED_SEARCH_QUERY_CHARS
  const save = () => {
    if (ready) props.onSave({ name: cleanName, query: cleanQuery, layout })
  }
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e.nativeEvent) || e.key !== 'Enter') return
    e.preventDefault()
    save()
  }
  const field = {
    className: 'pick-filter',
    type: 'text',
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    onKeyDown: onEnter,
  } as const

  return (
    <dialog {...dialog} className="sheet saved-search-dialog" aria-labelledby="saved-search-title">
      <h2 id="saved-search-title" className="sheet-title">
        {t(props.editing ? 'savedSearch.editTitle' : 'savedSearch.title')}
      </h2>
      <div className="saved-search-basics">
        <label className="sheet-field">
          <span className="sheet-detail">{t('savedSearch.nameLabel')}</span>
          <input
            {...field}
            aria-label={t('savedSearch.nameLabel')}
            autoFocus
            value={name}
            {...nameLimit}
          />
        </label>
        <label className="sheet-field">
          <span className="sheet-detail">{t('layout.label')}</span>
          <Select
            aria-label={t('layout.label')}
            value={layout}
            onChange={(event) => setLayout(event.target.value as ListLayout)}
          >
            {(['list', 'board', 'gallery', 'table'] as const).map((kind) => (
              <option key={kind} value={kind}>
                {t(`layout.${kind}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <label className="sheet-field">
        <span className="sheet-detail">{t('savedSearch.queryLabel')}</span>
        <input
          {...field}
          aria-label={t('savedSearch.queryLabel')}
          dir="auto"
          value={query}
          {...queryLimit}
        />
      </label>
      <SavedSearchCondition
        query={cleanQuery}
        tags={props.tags}
        bookTree={props.bookTree}
        onAdd={(next) => {
          setBefore([...before, query])
          setQuery(next)
        }}
      />
      <div className="saved-search-preview">
        {props.preview ? (
          <MatchCount preview={props.preview} query={cleanQuery} workspace={props.workspace} />
        ) : null}
        {before.length ? (
          <button
            className="sort-chip"
            type="button"
            aria-label={t('search.rule.undo')}
            onClick={() => {
              setQuery(before.at(-1)!)
              setBefore(before.slice(0, -1))
            }}
          >
            {t('search.rule.undo')}
          </button>
        ) : null}
      </div>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={props.onCancel}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="button button-default" disabled={!ready} onClick={save}>
          {t('dialog.save')}
        </button>
      </div>
    </dialog>
  )
}
