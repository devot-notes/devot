import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { jumpIndex } from '../listWindow'
import { useOutlineWindow } from './useOutlineWindow'
import { Chevron } from '../Chevron'
import { currentLocale, format, t } from '../i18n'
import { Icon } from '../icons/Icon'
import { formatNumber } from '../format'
import type { ScrollPane } from '../preview/scrollSync'
import type { Mode } from '../viewModes'
import type { TextStore } from '../textStore'
import { watchOutline } from './watchOutline'
import {
  currentHeading,
  headingPath,
  matchingHeadings,
  shownAncestor,
  shownHeadings,
  type OutlineHeading,
} from './headings'

import { matchingTasks, type TaskScope } from './taskOutline'
import type { LineStore } from './lineStore'
const depthOf = (headings: readonly OutlineHeading[], index: number) => {
  let depth = 0
  for (let i = headings[index]!.parent; i >= 0; i = headings[i]!.parent) depth++
  return depth
}

export interface OutlineTreeProps {
  headings: readonly OutlineHeading[]
  folded: ReadonlySet<string>
  taskScope?: TaskScope | undefined
  /** The source line the reader is at: the caret's, or the top of the preview. */
  line: number
  onJump: (line: number) => void
  onToggle: (key: string) => void
  onLeave: () => void
}

export function OutlineTree({ line, ...props }: OutlineTreeProps) {
  const row = currentHeading(props.headings, line)
  const current = props.taskScope && props.headings[row]?.line !== line ? -1 : row
  return <OutlineRows {...props} current={current} />
}

// Moving within one section should never reconcile the entire tree.
const OutlineRows = memo(function OutlineRows(
  props: Omit<OutlineTreeProps, 'line'> & { current: number },
) {
  const { headings, folded, current, taskScope } = props
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const filter = query.trim()
  const shown = useMemo(
    () =>
      taskScope
        ? matchingTasks(headings, taskScope, filter)
        : filter
          ? matchingHeadings(headings, filter)
          : shownHeadings(headings, folded),
    [headings, folded, filter, taskScope],
  )
  const marked = shownAncestor(headings, shown, current)
  const [active, setActive] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLElement>())
  const { visible, list, tabStop, totalHeight, onScroll, indexOf, pageSize } = useOutlineWindow(
    headings,
    shown,
    filter,
    marked,
    active,
    taskScope,
  )
  const pending = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (pending.current && active === pending.current) {
      rows.current.get(active)?.focus()
      pending.current = null
    }
  }, [active])

  if (!taskScope && headings.length === 0)
    return <p className="outline-empty">{t('outline.empty')}</p>

  const searchLabel = t(taskScope ? 'outline.taskFilter' : 'outline.filter')
  const move = (to: number | undefined) => {
    const key = to === undefined ? undefined : headings[to]?.key
    if (key === undefined) return
    setActive(key)
    const el = rows.current.get(key)
    if (el) el.focus()
    else pending.current = key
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
    const at = indexOf(index)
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
      case 'End':
      case 'PageUp':
      case 'PageDown':
        return handled(() => {
          const row = jumpIndex(event.key, at, shown.length, pageSize(index))
          if (row !== undefined) move(shown[row])
        })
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
          aria-label={searchLabel}
          aria-keyshortcuts="/"
          placeholder={searchLabel}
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
          {t(taskScope ? 'command.taskEmpty' : 'outline.noMatches')}
        </p>
      ) : (
        <ul
          className="outline-tree"
          role="tree"
          aria-label={t(taskScope ? 'command.tasks' : 'outline.label')}
          data-windowed={totalHeight !== undefined || undefined}
          ref={list}
          onScroll={onScroll}
        >
          {totalHeight !== undefined ? (
            <li role="none" aria-hidden="true" style={{ height: totalHeight }} />
          ) : null}
          {visible.map(({ index, height, top, position, siblings }) => {
            const heading = headings[index]!
            const branch = !filter && heading.hasChildren
            const isFolded = branch && folded.has(heading.key)
            const depth = filter ? 0 : depthOf(headings, index)
            const task = heading.task
            const label = task && !heading.label ? t('command.taskBlank') : heading.label
            const path = task
              ? [
                  format(t('preview.codeLine'), { n: formatNumber(heading.line, currentLocale()) }),
                  task.section,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : filter
                ? headingPath(headings, index)
                : ''
            const title = task
              ? [t(task.checked ? 'command.taskDone' : 'command.taskTodo'), label, path].join(' · ')
              : path
                ? path + ' / ' + label
                : label
            return (
              <li
                key={heading.key}
                role="none"
                style={top === undefined ? undefined : { top, height }}
              >
                <div
                  ref={(el) => {
                    if (el) rows.current.set(heading.key, el)
                    else rows.current.delete(heading.key)
                  }}
                  className="outline-row"
                  role="treeitem"
                  aria-level={depth + 1}
                  aria-posinset={position}
                  aria-setsize={siblings}
                  aria-expanded={branch ? !isFolded : undefined}
                  aria-current={index === marked ? 'location' : undefined}
                  tabIndex={index === tabStop ? 0 : -1}
                  data-current={index === marked ? '' : undefined}
                  title={title}
                  aria-label={task ? title : undefined}
                  style={{ '--outline-depth': depth } as React.CSSProperties}
                  onClick={() => {
                    setActive(heading.key)
                    props.onJump(heading.line)
                  }}
                  onFocus={() => setActive(heading.key)}
                  onKeyDown={(event) => onKeyDown(event, index)}
                >
                  {task ? (
                    <span
                      className="outline-task-state"
                      data-done={task.checked || undefined}
                      aria-hidden="true"
                    >
                      <Icon name={task.checked ? 'status.completed' : 'status.none'} size="sm" />
                    </span>
                  ) : branch ? (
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
                    {label}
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
  const [scope, setScope] = useState<'headings' | TaskScope>('headings')
  const tasks = scope !== 'headings'
  const [taskHint, setTaskHint] = useState(false)
  const [snapshot, setSnapshot] = useState<{ tasks: boolean; rows: readonly OutlineHeading[] }>()
  const headings = snapshot?.tasks === tasks ? snapshot.rows : undefined
  const reader = useRef<ReturnType<typeof watchOutline> | null>(null)
  useLayoutEffect(() => {
    const live = watchOutline(props.text, (rows) => setSnapshot({ tasks, rows }), {
      tasks,
      taskHint: setTaskHint,
    })
    reader.current = live
    return () => {
      reader.current = null
      live.close()
    }
  }, [props.text, tasks])
  const jump = useCallback(
    (target: number) => reader.current?.jump(target, props.onJump),
    [props.onJump],
  )
  const line = useReadingLine(props.mode, props.caret, props.previewPane)
  return (
    <nav className="outline" aria-label={t('outline.label')} aria-busy={headings === undefined}>
      {tasks || taskHint ? (
        <label className="outline-scope">
          <Icon name={tasks ? 'format.taskList' : 'outline'} size="sm" />
          <select
            className="note-info-select"
            aria-label={t('outline.scope')}
            value={scope}
            onChange={(event) => setScope(event.currentTarget.value as typeof scope)}
          >
            <option value="headings">{t('outline.headings')}</option>
            <option value="open">{t('outline.openTasks')}</option>
            <option value="all">{t('command.taskAll')}</option>
            <option value="done">{t('outline.doneTasks')}</option>
          </select>
        </label>
      ) : null}
      {headings ? (
        <OutlineTree
          key={tasks ? 'tasks' : 'headings'}
          taskScope={scope === 'headings' ? undefined : scope}
          headings={headings}
          folded={props.folded}
          line={line}
          onJump={jump}
          onToggle={props.onToggle}
          onLeave={leave}
        />
      ) : (
        <p className="outline-empty">{t(tasks ? 'command.taskLoading' : 'outline.loading')}</p>
      )}
    </nav>
  )
}
