import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { filterWords } from '../filterWords'
import { format, t } from '../i18n'
import { Icon } from '../icons/Icon'
import type { Backlink, UnlinkedMention } from './NoteInfoCard'

const PAGE_SIZE = 15

function focusRow(list: HTMLUListElement | null, index: number, action = false) {
  const item = list?.children.item(index)
  const target = item?.querySelector<HTMLButtonElement>(
    action ? '.note-info-mention-link:not(:disabled)' : '.note-info-link',
  )
  target?.focus()
  return !!target
}

function modified(event: KeyboardEvent) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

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
  const empty = useRef<HTMLParagraphElement>(null)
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
  const page = useRef<{ index: number; action: boolean } | null>(null)
  const linked = useRef<{
    index: number
    button: HTMLButtonElement
    row: HTMLButtonElement | null
  } | null>(null)
  useLayoutEffect(() => {
    if (!page.current || limit <= page.current.index) return
    focusRow(list.current, page.current.index, page.current.action)
    page.current = null
  }, [limit])

  useLayoutEffect(() => {
    const origin = linked.current
    if (!origin || linking !== undefined) return
    linked.current = null
    // A keyboard user may already be elsewhere by the time the link is saved.
    if (
      (document.activeElement !== document.body && document.activeElement !== origin.row) ||
      (list.current ?? empty.current)?.closest('[hidden]')
    )
      return
    if (origin.button.isConnected) origin.button.focus()
    else if (!focusRow(list.current, Math.min(origin.index, (matches?.length ?? 0) - 1)))
      (search.current ?? empty.current)?.focus()
  }, [linking, matches])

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
  const more = (action = false) => {
    if (matches.length <= limit) return false
    page.current = { index: limit, action }
    setLimit(limit + PAGE_SIZE)
    return true
  }
  const last = Math.min(limit, matches.length) - 1
  const navigate = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (event.nativeEvent.isComposing || modified(event)) return
    const target = event.target
    const action = target instanceof Element && !!target.closest('.note-info-mention-link')
    const rtl = document.dir === 'rtl'
    let moved = false
    switch (event.key) {
      case 'ArrowUp':
        if (!index && search.current) {
          search.current.focus()
          moved = true
        } else moved = focusRow(list.current, index - 1, action)
        break
      case 'ArrowDown':
        moved = index === last ? more(action) : focusRow(list.current, index + 1, action)
        break
      case 'Home':
        moved = focusRow(list.current, 0, action)
        break
      case 'End':
        moved = focusRow(list.current, last, action)
        break
      case rtl ? 'ArrowLeft' : 'ArrowRight':
        moved = !action && focusRow(list.current, index, true)
        break
      case rtl ? 'ArrowRight' : 'ArrowLeft':
        moved = action && focusRow(list.current, index)
        break
      case '/':
        if (search.current) {
          search.current.focus()
          search.current.select()
          moved = true
        }
        break
    }
    if (moved) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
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
              if (modified(event)) return
              if (event.key === 'Escape' && query) {
                event.preventDefault()
                event.stopPropagation()
                change('')
              } else if (event.key === 'Enter' && matches[0]) {
                event.preventDefault()
                event.stopPropagation()
                onOpen(matches[0].id)
              } else if (
                (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
                focusRow(list.current, event.key === 'ArrowDown' ? 0 : last)
              ) {
                event.preventDefault()
                event.stopPropagation()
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
          {matches.slice(0, limit).map((note, index) => {
            const name = note.name || t('note.untitled')
            const text = excerpt(note)
            const mark = 'highlight' in note ? note.highlight : undefined
            return (
              <li
                key={note.id}
                className={mentions ? 'note-info-mention' : undefined}
                aria-posinset={index + 1}
                aria-setsize={matches.length}
                onKeyDown={(event) => navigate(event, index)}
              >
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
                    {text ? (
                      <span className="note-info-excerpt">
                        {mark ? (
                          <>
                            {text.slice(0, mark.from)}
                            <mark>{text.slice(mark.from, mark.to)}</mark>
                            {text.slice(mark.to)}
                          </>
                        ) : (
                          text
                        )}
                      </span>
                    ) : null}
                  </span>
                </button>
                {mentions && onLink ? (
                  <button
                    type="button"
                    className="frontmatter-apply note-info-mention-link"
                    aria-label={format(t('noteInfo.linkMentionIn'), { note: name })}
                    aria-busy={linking === note.id}
                    disabled={linking !== undefined}
                    onClick={(event) => {
                      if (document.activeElement === event.currentTarget) {
                        // Disabling the focused action otherwise moves focus outside the
                        // inspector while the worker is still writing the link.
                        const row =
                          event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                            '.note-info-link',
                          ) ?? null
                        linked.current = { index, button: event.currentTarget, row }
                        row?.focus({ preventScroll: true })
                      }
                      onLink(note.id)
                    }}
                  >
                    {t(linking === note.id ? 'noteInfo.linking' : 'noteInfo.linkMention')}
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <p ref={empty} tabIndex={-1} role="status" className="note-info-empty">
          {query
            ? t('noteInfo.noResults')
            : t(mentions ? 'noteInfo.noMentions' : 'noteInfo.noBacklinks')}
        </p>
      )}
      {matches.length > limit ? (
        <button type="button" className="button note-info-more" onClick={() => more()}>
          {t('noteInfo.showMore')}
        </button>
      ) : null}
    </>
  )
}
