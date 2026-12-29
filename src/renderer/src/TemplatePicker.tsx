import { fieldStep } from './Picker'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { BookRecord, NoteSummary, TemplateDraft, TemplateFillTarget } from '../../core'
import { headline } from '../../core/extract'
import { sameName } from '../../core/tagNames'
import type { Core } from './core-client'
import { displayTitle, useHeadlines, type HeadlineLoader } from './headlines'
import { format, t } from './i18n'
import { isImeKey } from './ime'
import { useLocale } from './liveLocale'
import { Preview } from './preview/Preview'
import { starterTemplates } from './starterTemplates'
import { templateFilter, templateGroups } from './templates'
import { useModalDialog } from './modalDialog'

const optionId = (i: number) => `template-option-${i}`

type Draft = TemplateDraft & { bookId: string | null }

/**
 * Picks a template to make a note from (New Note from Template, Cmd+T):
 * recently used templates first, then the rest by title; type to filter,
 * arrow keys or a click to select, Return, a double click or Create to make
 * the note, Escape to cancel. The selected template is previewed as the
 * note it would make now: its title, the notebook, tags and status its
 * front matter sets, and its text as the preview shows it, variables filled in.
 */
export function TemplatePicker(props: {
  core: Core
  templates: readonly NoteSummary[]
  headlines?: HeadlineLoader | undefined
  recent: readonly string[]
  books: readonly BookRecord[]
  /** The notebook a note goes to when its template names none. */
  bookId: string | null
  locales: readonly string[]
  /** Undefined creates a note. Null means the open note is no longer available. */
  target?: TemplateFillTarget | null | undefined
  onCreate: (templateId: string) => void
  onCancel: () => void
}) {
  const { core, bookId, target } = props
  const locale = useLocale()
  const filter = useRef<HTMLInputElement>(null)
  const headlines = useHeadlines(props.headlines, props.templates)
  const dialog = useModalDialog({ onCancel: props.onCancel })
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string>()

  // Sort once per list or locale change. Keep the catalog order for
  // starters, except those promoted to Recently Used.
  const ordered = useMemo(() => {
    const starters = starterTemplates()
    const recent = new Set(props.recent)
    const choices: { id: string; title: string }[] = [
      ...props.templates,
      ...starters.filter((item) => recent.has(item.id)),
    ]
    return {
      ...templateGroups(choices, props.recent, '', props.locales.length ? props.locales : [locale]),
      builtIn: starters.filter((item) => !recent.has(item.id)),
    }
  }, [props.templates, props.recent, props.locales, locale])
  const groups = useMemo(() => {
    if (!query.trim()) return ordered
    const matches = templateFilter(query)
    const keep = (item: { id: string; title: string }) =>
      matches(displayTitle(item.title, headlines.get(item.id)))
    return {
      recent: ordered.recent.filter(keep),
      others: ordered.others.filter(keep),
      builtIn: ordered.builtIn.filter(keep),
    }
  }, [ordered, query, headlines])
  const { builtIn } = groups
  const { options, preferred } = useMemo(() => {
    const all = [...groups.recent, ...groups.others, ...groups.builtIn]
    const wanted = query.trim()
    const exact = wanted
      ? all.findIndex((item) => sameName(displayTitle(item.title, headlines.get(item.id)), wanted))
      : 0
    return { options: all, preferred: Math.max(0, exact) }
  }, [groups, query, headlines])
  // A refresh can reorder or remove rows while the picker is open. Never
  // accept a different template because it took the old row's position.
  const index = active === undefined ? preferred : options.findIndex((item) => item.id === active)
  const current = options[index]
  const [attempt, setAttempt] = useState(0)
  // A template can change in another window without changing its ID.
  // Keep the exact selection and catalog behind each preview response.
  const request = useMemo(() => {
    if (current && target !== null)
      return { core, current, bookId, target, books: props.books, attempt }
  }, [core, current, bookId, target, props.books, attempt])
  const [draft, setDraft] = useState<{ request: typeof request; draft: Draft | null }>()

  useEffect(() => {
    document.getElementById(optionId(index))?.scrollIntoView({ block: 'nearest' })
  }, [index])

  useEffect(() => {
    if (!request) return
    let alive = true
    request.core.templateDraft(request.current.id, Date.now(), request.bookId, request.target).then(
      (next) => alive && setDraft({ request, draft: next }),
      () => alive && setDraft({ request, draft: null }),
    )
    return () => {
      alive = false
    }
  }, [request])
  const shown = draft && draft.request === request ? draft.draft : undefined
  const firstLine = shown ? headline(shown.body) : undefined
  const shownTitle = shown ? displayTitle(shown.title, firstLine) : ''
  const bookName = shown ? request?.books.find((b) => b.id === shown.bookId)?.name : undefined
  const canPick = !!request && shown !== null
  const pick = () => {
    if (canPick) props.onCreate(request.current.id)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e.nativeEvent) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const next = fieldStep(e.key, index, options.length)
    if (next !== undefined) {
      e.preventDefault()
      if (next >= 0) setActive(options[next]?.id)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick()
    }
  }

  const row = (template: { id: string; title: string }, i: number) => (
    <div
      key={template.id}
      id={optionId(i)}
      className="pick-row"
      role="option"
      aria-selected={i === index}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setActive(template.id)}
      onDoubleClick={i === index ? pick : undefined}
    >
      <span className="pick-name">{displayTitle(template.title, headlines.get(template.id))}</span>
    </div>
  )
  const grouped = groups.recent.length > 0

  return (
    <dialog {...dialog} className="sheet templates" aria-labelledby="templates-title">
      <h2 id="templates-title" className="sheet-title">
        {t(target !== undefined ? 'templates.chooseTitle' : 'templates.pickTitle')}
      </h2>
      <div className="templates-body">
        <div className="templates-pick">
          <input
            ref={filter}
            className="pick-filter"
            type="text"
            role="combobox"
            aria-label={t('templates.filter')}
            placeholder={t('templates.filter')}
            aria-expanded="true"
            aria-controls="template-options"
            aria-autocomplete="list"
            aria-activedescendant={current ? optionId(index) : undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(undefined)
            }}
            onKeyDown={onKeyDown}
          />
          <div
            id="template-options"
            className="pick-list templates-list"
            role="listbox"
            aria-label={t('sidebar.templates')}
          >
            {grouped ? (
              <div role="group" aria-label={t('templates.recent')}>
                <div className="pick-group" aria-hidden="true">
                  {t('templates.recent')}
                </div>
                {groups.recent.map((template, i) => row(template, i))}
              </div>
            ) : null}
            {groups.others.length > 0 ? (
              <div role="group" aria-label={t('sidebar.templates')}>
                {grouped || builtIn.length > 0 ? (
                  <div className="pick-group" aria-hidden="true">
                    {t('sidebar.templates')}
                  </div>
                ) : null}
                {groups.others.map((template, i) => row(template, groups.recent.length + i))}
              </div>
            ) : null}
            {builtIn.length > 0 ? (
              <div role="group" aria-label={t('templates.builtIn')}>
                <div className="pick-group" aria-hidden="true">
                  {t('templates.builtIn')}
                </div>
                {builtIn.map((template, i) =>
                  row(template, groups.recent.length + groups.others.length + i),
                )}
              </div>
            ) : null}
          </div>
          {options.length === 0 ? <p className="sheet-detail">{t('templates.noMatches')}</p> : null}
        </div>
        <section
          key={current?.id}
          className="templates-preview"
          aria-label={t('templates.preview')}
          aria-busy={!!request && shown === undefined}
          tabIndex={0}
        >
          {target === null ? (
            <p className="sheet-detail" role="status">
              {t('templates.targetUnavailable')}
            </p>
          ) : !current && options.length > 0 ? (
            <p className="sheet-detail" role="status">
              {t('templates.unavailable')}
            </p>
          ) : shown === null ? (
            <>
              <p className="sheet-error" role="alert">
                {t('templates.previewFailed')}
              </p>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setAttempt((value) => value + 1)
                  filter.current?.focus()
                }}
              >
                {t('templates.retry')}
              </button>
            </>
          ) : null}
          {shown ? (
            <>
              {shownTitle === firstLine ? null : (
                <h3 className="templates-preview-title">{shownTitle}</h3>
              )}
              <p className="templates-preview-meta">
                {bookName !== undefined ? (
                  <span>{format(t('templates.notebook'), { name: bookName })}</span>
                ) : null}
                {shown.tags.length > 0 ? (
                  <span>{format(t('templates.tags'), { tags: shown.tags.join(', ') })}</span>
                ) : null}
                {shown.status !== null && shown.status !== 'none' ? (
                  <span>
                    {format(t('templates.status'), { status: t(`status.${shown.status}`) })}
                  </span>
                ) : null}
              </p>
              <div className="templates-preview-body">
                <Preview core={core} markdown={shown.body} onOpenNote={() => {}} />
              </div>
            </>
          ) : null}
        </section>
      </div>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={props.onCancel}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="button button-default" disabled={!canPick} onClick={pick}>
          {t(target !== undefined ? 'templates.use' : 'templates.create')}
        </button>
      </div>
    </dialog>
  )
}
