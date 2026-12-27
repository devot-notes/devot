import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { Chevron } from '../Chevron'
import { currentLocale, t } from '../i18n'
import { Icon } from '../icons/Icon'
import { formatNumber } from '../format'
import type { ScrollPane } from '../preview/scrollSync'
import type { Mode } from '../viewModes'
import { useText, type TextStore } from '../textStore'
import {
  currentHeading,
  headingPath,
  matchingHeadings,
  outlineHeadings,
  shownAncestor,
  shownHeadings,
  type OutlineHeading,
} from './headings'

import type { LineStore } from './lineStore'
const depthOf = (headings: readonly OutlineHeading[], index: number) => {
  let depth = 0
  for (let i = headings[index]!.parent; i >= 0; i = headings[i]!.parent) depth++
  return depth
}

export interface OutlineTreeProps {
  headings: readonly OutlineHeading[]
  folded: ReadonlySet<string>
  /** The source line the reader is at: the caret's, or the top of the preview. */
  line: number
  onJump: (line: number) => void
  onToggle: (key: string) => void
  onLeave: () => void
}

export function OutlineTree({ line, ...props }: OutlineTreeProps) {
  return <OutlineRows {...props} current={currentHeading(props.headings, line)} />
}

// Moving within one section should never reconcile the entire tree.
const OutlineRows = memo(function OutlineRows(
  props: Omit<OutlineTreeProps, 'line'> & { current: number },
) {
  const { headings, folded, current } = props
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const filter = query.trim()
  const shown = useMemo(
    () => (filter ? matchingHeadings(headings, filter) : shownHeadings(headings, folded)),
    [headings, folded, filter],
  )
  const marked = shownAncestor(headings, shown, current)
  const [active, setActive] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLElement>())
  const tabStop =
    (active === null ? undefined : shown.find((i) => headings[i]!.key === active)) ??
    (marked >= 0 ? marked : shown[0])

  if (headings.length === 0) return <p className="outline-empty">{t('outline.empty')}</p>

  const move = (to: number | undefined) => {
    const key = to === undefined ? undefined : headings[to]?.key
    if (key === undefined) return
    setActive(key)
    rows.current.get(key)?.focus()
  }

  const clear = () => {
    setQuery('')
    setActive(null)
    input.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent, index?: number) => {
    if (
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    const handled = (run: () => void) => {
      event.preventDefault()
      event.stopPropagation()
      run()
    }
    if (event.key === 'Escape') return handled(query ? clear : props.onLeave)
    if (index === undefined) {
      if (event.key === 'ArrowDown') return handled(() => move(shown[0]))
      if (event.key === 'ArrowUp') return handled(() => move(shown.at(-1)))
      if (event.key === 'Enter')
        return handled(() => {
          const first = shown[0]
          if (first === undefined) return
          move(first)
          props.onJump(headings[first]!.line)
        })
      return
    }
    const heading = headings[index]!
    const at = shown.indexOf(index)
    const rtl = document.dir === 'rtl'
    switch (event.key) {
      case '/':
        return handled(() => {
          input.current?.focus()
          input.current?.select()
        })
      case 'ArrowDown':
        return handled(() => move(shown[at + 1]))
      case 'ArrowUp':
        return handled(() => move(shown[at - 1]))
      case 'Home':
        return handled(() => move(shown[0]))
      case 'End':
        return handled(() => move(shown[shown.length - 1]))
      case rtl ? 'ArrowLeft' : 'ArrowRight':
        return handled(() => {
          if (filter || !heading.hasChildren) return
          if (folded.has(heading.key)) props.onToggle(heading.key)
          else move(shown[at + 1])
        })
      case rtl ? 'ArrowRight' : 'ArrowLeft':
        return handled(() => {
          if (filter) return
          if (heading.hasChildren && !folded.has(heading.key)) props.onToggle(heading.key)
          else move(heading.parent >= 0 ? heading.parent : undefined)
        })
      case 'Enter':
        return handled(() => props.onJump(heading.line))
    }
  }

  return (
    <>
      <div className="outline-filter search-field">
        <Icon name="search" size="sm" />
        <input
          ref={input}
          type="text"
          role="searchbox"
          aria-label={t('outline.filter')}
          aria-keyshortcuts="/"
          placeholder={t('outline.filter')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(null)
          }}
          onKeyDown={(event) => onKeyDown(event)}
        />
        {query ? (
          <>
            {shown.length > 0 ? (
              <span role="status">{formatNumber(shown.length, currentLocale())}</span>
            ) : null}
            <button
              type="button"
              className="search-clear"
              aria-label={t('search.clear')}
              onClick={clear}
            >
              <Icon name="tag.remove" size="sm" />
            </button>
          </>
        ) : (
          <kbd className="palette-key" aria-hidden="true">
            /
          </kbd>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="outline-empty" role="status">
          {t('outline.noMatches')}
        </p>
      ) : (
        <ul className="outline-tree" role="tree" aria-label={t('outline.label')}>
          {shown.map((index) => {
            const heading = headings[index]!
            const branch = !filter && heading.hasChildren
            const isFolded = branch && folded.has(heading.key)
            const depth = filter ? 0 : depthOf(headings, index)
            const path = filter ? headingPath(headings, index) : ''
            return (
              <li key={heading.key} role="none">
                <div
                  ref={(el) => {
                    if (el) rows.current.set(heading.key, el)
                    else rows.current.delete(heading.key)
                  }}
                  className="outline-row"
                  role="treeitem"
                  aria-level={depth + 1}
                  aria-expanded={branch ? !isFolded : undefined}
                  aria-current={index === marked ? 'location' : undefined}
                  tabIndex={index === tabStop ? 0 : -1}
                  data-current={index === marked ? '' : undefined}
                  title={path ? path + ' / ' + heading.label : heading.label}
                  style={{ '--outline-depth': depth } as React.CSSProperties}
                  onClick={() => {
                    setActive(heading.key)
                    props.onJump(heading.line)
                  }}
                  onFocus={() => setActive(heading.key)}
                  onKeyDown={(event) => onKeyDown(event, index)}
                >
                  {branch ? (
                    <span
                      className="outline-fold"
                      aria-hidden="true"
                      onClick={(event) => {
                        event.stopPropagation()
                        props.onToggle(heading.key)
                      }}
                    >
                      <Chevron open={!isFolded} closed="right" />
                    </span>
                  ) : filter ? null : (
                    <span className="outline-fold" aria-hidden="true" />
                  )}
                  <span className="outline-label">
                    {heading.label}
                    {path ? <span className="outline-path">{path}</span> : null}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
})

function useReadingLine(mode: Mode, caret: LineStore, preview: ScrollPane | null) {
  const caretLine = useSyncExternalStore(caret.subscribe, caret.get)
  const [top, setTop] = useState(1)
  useEffect(() => {
    if (mode !== 'preview' || !preview) return
    let frame = 0
    const read = () => {
      frame = 0
      setTop(Math.floor(preview.topLine() + 0.01))
    }
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(read)
    }
    read()
    preview.element.addEventListener('scroll', onScroll, { passive: true })
    const unlisten = preview.onLayout?.(onScroll)
    return () => {
      unlisten?.()
      cancelAnimationFrame(frame)
      preview.element.removeEventListener('scroll', onScroll)
    }
  }, [mode, preview])
  return mode === 'preview' ? top : caretLine
}

export interface OutlinePanelProps {
  text: TextStore
  caret: LineStore
  mode: Mode
  previewPane: ScrollPane | null
  folded: ReadonlySet<string>
  onToggle: (key: string) => void
  onJump: (line: number) => void
  onLeave: () => void
}

export function OutlinePanel(props: OutlinePanelProps) {
  const { previewPane, mode, onLeave } = props
  const leave = useCallback(() => {
    const pane = previewPane?.element
    if (mode === 'preview' && pane instanceof HTMLElement) pane.focus({ preventScroll: true })
    else onLeave()
  }, [mode, previewPane, onLeave])
  const text = useDeferredValue(useText(props.text))
  const headings = useMemo(() => outlineHeadings(text), [text])
  const line = useReadingLine(props.mode, props.caret, props.previewPane)
  return (
    <nav className="outline" aria-label={t('outline.label')}>
      <OutlineTree
        headings={headings}
        folded={props.folded}
        line={line}
        onJump={props.onJump}
        onToggle={props.onToggle}
        onLeave={leave}
      />
    </nav>
  )
}
