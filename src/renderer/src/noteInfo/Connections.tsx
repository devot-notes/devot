import { useMemo, useRef, useState } from 'react'
import { filterWords } from '../filterWords'
import { format, t } from '../i18n'
import { Icon } from '../icons/Icon'
import type { Backlink, UnlinkedMention } from './NoteInfoCard'

const PAGE_SIZE = 15

function excerpt(note: Backlink | UnlinkedMention) {
  return 'excerpt' in note ? note.excerpt : undefined
}

type Props = {
  kind: 'backlinks' | 'mentions'
  notes: readonly (Backlink | UnlinkedMention)[] | undefined
  retry: (() => void) | undefined
  onOpen: (id: string) => void
  onLink?: ((id: string) => void) | undefined
  linking?: string | undefined
  linkFailed?: boolean | undefined
}

/** Keep long lists small at first. Filtering always sees all loaded results and mention excerpts. */
export function Connections({ kind, notes, retry, onOpen, onLink, linking, linkFailed }: Props) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const mentions = kind === 'mentions'
  const placeholder = t(mentions ? 'noteInfo.filterMentions' : 'noteInfo.filterBacklinks')
  const matches = useMemo(() => {
    if (!query.trim()) return notes
    const matchesText = filterWords(query)
    return notes?.filter((note) =>
      matchesText((note.name || t('note.untitled')) + ' ' + (excerpt(note) ?? '')),
    )
  }, [notes, query])
  const change = (next: string) => {
    setQuery(next)
    setLimit(PAGE_SIZE)
  }
  if (retry)
    return (
      <div className="note-info-empty" role="alert">
        {t(mentions ? 'noteInfo.mentionsFailed' : 'noteInfo.backlinksFailed')}
        <button type="button" className="button note-info-retry" onClick={retry}>
          {t('noteInfo.retry')}
        </button>
      </div>
    )

  if (!notes || !matches)
    return (
      <p className="note-info-empty pending-text" role="status">
        {t(mentions ? 'noteInfo.findingMentions' : 'noteInfo.findingBacklinks')}
      </p>
    )
  return (
    <>
      {notes.length > PAGE_SIZE || query ? (
        <div className="note-info-filter search-field">
          <Icon name="search" size="sm" />
          <input
            type="text"
            role="searchbox"
            ref={search}
            aria-label={placeholder}
            placeholder={placeholder}
            value={query}
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                event.stopPropagation()
                return
              }
              if (event.key === 'Escape' && query) {
                event.preventDefault()
                event.stopPropagation()
                change('')
              } else if (event.key === 'Enter' && matches[0]) {
                event.preventDefault()
                event.stopPropagation()
                onOpen(matches[0].id)
              } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                list.current?.querySelector<HTMLButtonElement>('.note-info-link')?.focus()
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              aria-label={t('search.clear')}
              onClick={() => {
                change('')
                search.current?.focus()
              }}
            >
              <Icon name="tag.remove" size="sm" />
            </button>
          ) : null}
        </div>
      ) : null}
      {linkFailed ? (
        <p role="alert" className="note-info-empty">
          {t('noteInfo.linkFailed')}
        </p>
      ) : null}
      {matches.length ? (
        <ul ref={list} className="note-info-links">
          {matches.slice(0, limit).map((note) => {
            const name = note.name || t('note.untitled')
            const text = excerpt(note)
            return (
              <li key={note.id} className={mentions ? 'note-info-mention' : undefined}>
                <button
                  type="button"
                  className="note-info-row note-info-link"
                  title={text || name}
                  onClick={() => onOpen(note.id)}
                >
                  <span className="note-info-icon">
                    <Icon name="backlink" size="sm" />
                  </span>
                  <span className="note-info-value">
                    {name}
                    {text ? <span className="note-info-excerpt">{text}</span> : null}
                  </span>
                </button>
                {mentions && onLink ? (
                  <button
                    type="button"
                    className="frontmatter-apply note-info-mention-link"
                    aria-label={format(t('noteInfo.linkMentionIn'), { note: name })}
                    aria-busy={linking === note.id}
                    disabled={linking !== undefined}
                    onClick={() => onLink(note.id)}
                  >
                    {t(linking === note.id ? 'noteInfo.linking' : 'noteInfo.linkMention')}
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <p role="status" className="note-info-empty">
          {query
            ? t('noteInfo.noResults')
            : t(mentions ? 'noteInfo.noMentions' : 'noteInfo.noBacklinks')}
        </p>
      )}
      {matches.length > limit ? (
        <button
          type="button"
          className="button note-info-more"
          onClick={() => setLimit(limit + PAGE_SIZE)}
        >
          {t('noteInfo.showMore')}
        </button>
      ) : null}
    </>
  )
}
