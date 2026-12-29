import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react'
import type { BookNode } from '../../../core/books'
import { clamp } from '../../../core/clamp'
import type { TagRecord } from '../../../core/storage'
import { BookIcon } from '../BookIcon'
import { filterWords } from '../filterWords'
import { countOf, noteCount } from '../format'
import { currentLocale, t } from '../i18n'
import { Icon } from '../icons/Icon'
import { isImeKey } from '../ime'
import { useOutsidePress } from '../outsidePress'
import { fieldStep } from '../Picker'
import { filterRowOf, format, libraryRow } from './model'
import { TagGlyph } from './NameField'
import type { SidebarView } from './view'
import './finder.css'

const PAGE = 40

type Book = { book: BookNode; parent: Book | undefined; path: string }
type Match = Book | { tag: TagRecord }

const matchKey = (item: Match) => ('book' in item ? 'book:' + item.book.id : 'tag:' + item.tag.id)

function indexBooks(tree: readonly BookNode[]) {
  const entries: Book[] = []
  function visit(nodes: readonly BookNode[], parent?: Book) {
    const path = parent ? [parent.path, parent.book.name].filter(Boolean).join(' / ') : ''
    for (const book of nodes) {
      const entry = { book, parent, path }
      entries.push(entry)
      if (book.children.length) visit(book.children, entry)
    }
  }
  visit(tree)
  return entries
}

// Direct name matches precede notebooks found through their parent path.
// Keep the sidebar's order within each group, including pinned tags.
function matching(books: Book[], tags: readonly TagRecord[], query: string) {
  const tagsOnly = /^[#\uff03]/.test(query)
  const match = filterWords(tagsOnly ? query.slice(1) : query)
  const hits: Match[] = []
  const nested: Book[] = []
  if (!tagsOnly)
    for (const entry of books) {
      if (!query || match(entry.book.name)) hits.push(entry)
      else if (entry.path && match(entry.path + ' / ' + entry.book.name)) nested.push(entry)
    }
  for (const tag of tags) if (!query || match(tag.name)) hits.push({ tag })
  return hits.concat(nested)
}

export interface FinderHandle {
  onKey: (event: KeyboardEvent) => void
}

// Keep both the query and the active option local. Typing or moving through
// results must never rebuild a large tree or change the note list.
export function SidebarFinder({ view, ref }: { view: SidebarView; ref: Ref<FinderHandle> }) {
  const [seed, setSeed] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  const origin = useRef<HTMLElement>(null)
  const open = (from: HTMLElement, text: string) => {
    origin.current = from
    setSeed(text)
  }
  useImperativeHandle(ref, () => ({
    onKey(event) {
      if (
        !(event.target instanceof HTMLElement) ||
        !event.target.dataset['sidebarRow'] ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.repeat ||
        isImeKey(event.nativeEvent)
      )
        return
      if (!/^[\p{L}\p{N}#\uff03/]$/u.test(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      open(event.target, event.key === '/' ? '' : event.key)
    },
  }))
  const pending = useRef<string | HTMLElement | null>(null)
  useLayoutEffect(() => {
    const target = pending.current
    if (seed !== undefined || !target) return
    pending.current = null
    // Newly opened descendants get their refs later in the same commit.
    queueMicrotask(() => {
      if (!trigger.current) return
      const row =
        typeof target === 'string' ? view.elements.rowElements.current.get(target) : target
      const destination = row?.isConnected ? row : trigger.current
      destination.focus({ preventScroll: true })
      destination.scrollIntoView({ block: 'nearest' })
    })
  }, [seed, view.elements.rowElements])
  const close = (focus?: string | null) => {
    pending.current = focus === undefined ? origin.current : focus
    setSeed(undefined)
  }
  return seed === undefined ? (
    <button
      type="button"
      className="tool tool-small sidebar-find-trigger"
      ref={trigger}
      data-shifted={view.props.headerAction ? '' : undefined}
      aria-label={t('sidebar.find')}
      aria-keyshortcuts="/"
      title={t('sidebar.find') + ' (/)'}
      onClick={(e) => open(e.currentTarget, '')}
    >
      <Icon name="search" size="sm" />
    </button>
  ) : (
    <FinderPanel view={view} seed={seed} close={close} />
  )
}

function FinderPanel({
  view,
  seed,
  close,
}: {
  view: SidebarView
  seed: string
  close: (focus?: string | null) => void
}) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(seed)
  const results = useRef<HTMLUListElement>(null)
  const [active, setActive] = useState<{ at: number; item: Match }>()
  const books = useMemo(() => indexBooks(view.props.tree), [view.props.tree])
  const matches = useMemo(
    () => matching(books, view.orderedTags, query.trim()),
    [books, view.orderedTags, query],
  )
  // Sync can insert a row above the one the user chose. Follow its ID,
  // or wait for a new choice if it disappeared, never select its neighbor.
  const index = useMemo(() => {
    if (!active) return matches.length ? 0 : -1
    if (matches[active.at] === active.item) return active.at
    const key = matchKey(active.item)
    return matches.findIndex((item) => matchKey(item) === key)
  }, [active, matches])
  const highlight = (at: number) => {
    const item = matches[at]
    if (item) setActive({ at, item })
  }
  const offset = index < 0 ? 0 : Math.floor(index / PAGE) * PAGE
  const page = matches.slice(offset, offset + PAGE)
  const activeId = index < 0 ? undefined : id + '-' + index
  useOutsidePress(panel, () => close(null), { capture: true })
  useLayoutEffect(() => input.current?.focus(), [])
  useLayoutEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])
  const choose = (item: Match) => {
    const row =
      'tag' in item
        ? filterRowOf({ kind: 'tag', tagId: item.tag.id })
        : libraryRow({ kind: 'book', id: item.book.id })
    const parents: string[] = []
    if ('book' in item) for (let p = item.parent; p; p = p.parent) parents.push(p.book.id)
    view.folds.revealPath('tag' in item ? 'tags' : 'books', parents)
    view.keys.arrive(row, false)
    close(row.key)
  }
  const move = (by: number) => {
    highlight(clamp(index + by, 0, matches.length - 1))
    input.current?.focus()
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || isImeKey(event.nativeEvent)) return
    if (event.key === 'Escape') close()
    else if (event.target === input.current && !event.shiftKey) {
      const next = fieldStep(event.key, index, matches.length)
      if (next !== undefined) highlight(next)
      else if (event.key === 'PageDown') move(PAGE)
      else if (event.key === 'PageUp') move(-PAGE)
      else if (event.key === 'Enter') {
        const choice = matches[index]
        if (choice && !event.repeat) choose(choice)
      } else return
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div
      ref={panel}
      role="search"
      aria-label={t('sidebar.find')}
      className="sidebar-finder"
      onKeyDown={onKey}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          close(null)
      }}
    >
      <div className="search-field">
        <input
          ref={input}
          role="combobox"
          aria-label={t('sidebar.find')}
          placeholder={t('sidebar.findPlaceholder')}
          dir="auto"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-controls={id}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(undefined)
            if (results.current) results.current.scrollTop = 0
          }}
        />
        <button
          type="button"
          className="tool tool-small"
          title={t('sidebar.findClose')}
          aria-label={t('sidebar.findClose')}
          onClick={() => close()}
        >
          <Icon name="settings.clear" size="sm" />
        </button>
      </div>
      <ul
        ref={results}
        id={id}
        className="sidebar-find-results"
        role="listbox"
        aria-label={t('sidebar.find')}
      >
        {page.map((item, i) => {
          const entry = 'tag' in item ? item.tag : item.book
          const { name } = entry
          const path = 'book' in item ? item.path : ''
          const group = t('tag' in item ? 'sidebar.tags' : 'sidebar.notebooks')
          const count =
            ('tag' in item ? view.props.tagCounts : view.props.counts).get(entry.id) ?? 0
          return (
            <li
              key={matchKey(item)}
              id={id + '-' + (offset + i)}
              role="option"
              aria-selected={offset + i === index}
              aria-setsize={matches.length}
              aria-posinset={offset + i + 1}
              title={path ? path + ' / ' + name : name}
              aria-label={[name, group, path, noteCount(count, currentLocale())]
                .filter(Boolean)
                .join(', ')}
              aria-description={
                'tag' in item && view.pinnedTags.has(entry.id) ? t('sidebar.pinned') : undefined
              }
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
            >
              {'tag' in item ? (
                <TagGlyph color={item.tag.color} name={name} />
              ) : (
                <BookIcon icon={item.book.icon} color={item.book.iconColor} size="md" />
              )}
              <span className="source-label">
                <span dir="auto">{name}</span>
                {path ? <small dir="auto">{path}</small> : null}
              </span>
              <span className="source-count">{format(count)}</span>
            </li>
          )
        })}
      </ul>
      <div className="sidebar-find-pages">
        <span role="status">
          {!matches.length
            ? t('noteInfo.noResults')
            : matches.length > PAGE
              ? format(offset + 1) +
                '\u2013' +
                format(offset + page.length) +
                ' / ' +
                format(matches.length)
              : countOf(matches.length, currentLocale(), 'find.countOne', 'find.countOther')}
        </span>
        {matches.length > PAGE ? (
          <>
            <button
              type="button"
              className="tool tool-small"
              disabled={!offset}
              title={t('sidebar.findPrevious')}
              aria-label={t('sidebar.findPrevious')}
              onClick={() => move(-PAGE)}
            >
              <Icon name="find.previous" size="sm" />
            </button>
            <button
              type="button"
              className="tool tool-small"
              disabled={offset + PAGE >= matches.length}
              title={t('sidebar.findNext')}
              aria-label={t('sidebar.findNext')}
              onClick={() => move(PAGE)}
            >
              <Icon name="find.next" size="sm" />
            </button>
          </>
        ) : null}
      </div>
    </div>
  )
}
