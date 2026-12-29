import './tasksDialog.css'
import { TaskScheduleForm } from './TaskScheduleForm'
import {
  taskDay,
  taskSchedule,
  taskLabelText,
  type TaskFilter,
  type TaskEdit,
} from '../../core/taskSchedule'
import { useSheetRows } from './sheetRows'
import { useEffect, useState, useRef, useLayoutEffect } from 'react'
import { Marked } from './Marked'
import { Icon } from './icons/Icon'
import { isImeKey } from './ime'
import { MAX_TERM_CHARS, SEARCH_LIMIT, searchPattern } from '../../core/search'
import type { LibraryTask, TaskState } from '../../core/storage'
import type { Core } from './core-client'
import { NOTES_LOADED } from './externalChanges'
import { format, t } from './i18n'
import { useModalDialog } from './modalDialog'
import { Select } from './Select'

type Filter = TaskState | Exclude<TaskFilter, 'reminders'>
type Page = { rows: LibraryTask[]; capped: boolean }
export function TasksDialog({
  core,
  workspace,
  editing,
  applyToOpenNote,
  onRefresh,
  onOpen,
  onClose,
}: {
  core: Pick<Core, 'taskRows'> & Partial<Pick<Core, 'editTask' | 'flush'>>
  editing?: boolean
  applyToOpenNote?: (id: string, update: Uint8Array) => void
  onRefresh?: () => Promise<unknown>
  workspace: { id: string; name: string } | undefined
  onOpen: (row: LibraryTask) => void
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expanded, expand] = useState<string>()
  const restore = useRef<number | undefined>(undefined)
  const dialog = useModalDialog({
    onCancel: expanded ? () => expand(undefined) : onClose,
    busy: saving,
    followClose: true,
  })
  const writable = editing && core.editTask && applyToOpenNote
  const [state, setState] = useState<Filter>('todo')
  const [value, setValue] = useState('')
  const term = value.trim()
  const [composing, setComposing] = useState(false)
  const [generation, reload] = useState(0)
  const [result, setResult] = useState<{
    term: string
    generation: number
    state: Filter
    bookId: string | undefined
    page: Page | null
  }>()
  const bookId = workspace?.id
  const [day, setDay] = useState(() => taskDay())
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = taskDay()
      if (next !== day) {
        setDay(next)
        reload((n) => n + 1)
      }
    }, 30000)
    return () => window.clearInterval(timer)
  }, [day])
  useEffect(() => {
    let current = true
    const refresh = () => {
      current = false
      reload((n) => n + 1)
    }
    window.addEventListener(NOTES_LOADED, refresh)
    const receive = (page: Page | null) => {
      if (current) setResult({ term, generation, state, bookId, page })
    }
    const read = () => {
      const scope = bookId ? { bookId, filter: null } : undefined
      const load =
        state === 'today' || state === 'overdue' || state === 'scheduled'
          ? core.taskRows('todo', scope, term || undefined, state)
          : term
            ? core.taskRows(state, scope, term)
            : core.taskRows(state, scope)
      void load.then(receive, () => receive(null))
    }
    const timer = !composing && term ? window.setTimeout(read, 180) : undefined
    if (!composing && !term) read()
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      current = false
      window.removeEventListener(NOTES_LOADED, refresh)
    }
  }, [core, state, bookId, generation, term, composing])
  const page =
    result?.state === state &&
    result.term === term &&
    result.bookId === bookId &&
    (result.page || result.generation === generation)
      ? result.page
      : undefined
  const refreshing = saving || composing || result?.generation !== generation
  const pattern = searchPattern(term ? [term] : [])
  const keyOf = (row: LibraryTask) => row.noteId + ':' + row.at
  const rowProps = useSheetRows(page?.rows.map(keyOf) ?? [])
  useLayoutEffect(() => {
    if (restore.current === undefined || refreshing || page === undefined) return
    const buttons = dialog.ref.current?.querySelectorAll<HTMLElement>('[data-sheet-row]')
    const target =
      buttons?.[Math.min(restore.current, buttons.length - 1)] ??
      dialog.ref.current?.querySelector<HTMLInputElement>('input')
    target?.focus()
    restore.current = undefined
  }, [page, refreshing, dialog.ref])
  const edit = async (row: LibraryTask, change: TaskEdit, index: number) => {
    if (!editing || !core.editTask || !applyToOpenNote || refreshing) return
    setSaving(true)
    setFailed(false)
    try {
      const update = await core.editTask(row, change)
      applyToOpenNote(row.noteId, update)
      await core.flush?.()
      await onRefresh?.()
    } catch {
      setFailed(true)
    } finally {
      restore.current = index
      expand(undefined)
      reload((n) => n + 1)
      setSaving(false)
    }
  }
  return (
    <dialog {...dialog} className="sheet task-sheet" aria-labelledby="tasks-title">
      <h2 id="tasks-title" className="sheet-title">
        {t('command.tasks')}
        {workspace && <> · {workspace.name}</>}
      </h2>
      <div className="sheet-detail find-row">
        <input
          type="search"
          className="find-field"
          value={value}
          spellCheck={false}
          autoComplete="off"
          aria-label={t('command.taskFind')}
          placeholder={t('command.taskFind')}
          maxLength={MAX_TERM_CHARS}
          onChange={(e) => {
            expand(undefined)
            setValue(e.currentTarget.value)
          }}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onKeyDown={(e) => {
            if (isImeKey(e.nativeEvent)) return
            if (e.key === 'Escape' && value) {
              e.preventDefault()
              e.stopPropagation()
              setValue('')
            } else if (!refreshing && page?.rows[0] && e.key === 'Enter') {
              e.preventDefault()
              onOpen(page.rows[0])
            } else if (e.key === 'ArrowDown' && page?.rows.length) {
              e.preventDefault()
              dialog.ref.current?.querySelector<HTMLElement>('[data-sheet-row]')?.focus()
            }
          }}
        />
        <Select
          aria-label={t('command.taskState')}
          value={state}
          onChange={(e) => {
            expand(undefined)
            setState(e.target.value as Filter)
          }}
        >
          <option value="todo">{t('command.taskTodo')}</option>
          <option value="today">{t('command.taskToday')}</option>
          <option value="overdue">{t('command.taskOverdue')}</option>
          <option value="scheduled">{t('command.taskScheduled')}</option>
          <option value="done">{t('command.taskDone')}</option>
          <option value="task">{t('command.taskAll')}</option>
        </Select>
      </div>
      {failed && (
        <p className="sheet-error" role="alert">
          {t('command.taskChanged')}
        </p>
      )}
      {page === null ? (
        <p className="sheet-error" role="alert">
          {t('command.taskFailed')}{' '}
          <button className="button" onClick={() => reload((n) => n + 1)}>
            {t('command.taskRetry')}
          </button>
        </p>
      ) : !page || !page.rows.length ? (
        <p className="sheet-detail" role="status">
          {page ? t('command.taskEmpty') : t('command.taskLoading')}{' '}
          {page && !term && state === 'todo' && t('command.taskEmptyHint')}
        </p>
      ) : (
        <ul
          className="pick-list"
          data-sheet-list=""
          aria-busy={refreshing}
          aria-labelledby="tasks-title"
        >
          {page.rows.map((row, index) => {
            const key = keyOf(row)
            const props = rowProps(key)
            const label = taskLabelText(row.excerpt ?? row.text) || t('command.taskBlank')
            const { due, remind, repeat } = taskSchedule(row.text)
            const toggle = row.checked
              ? t('command.taskReopen')
              : repeat
                ? t('command.taskNext')
                : t('command.taskToggle')
            const formKey = key + ':' + row.bodyVersion + ':' + (bookId ?? '')
            const open = expanded === formKey
            const icon = <Icon name={row.checked ? 'status.completed' : 'status.none'} size="sm" />
            return (
              <li key={key}>
                <div className="task-line">
                  {writable && (
                    <button
                      className="tool tool-small"
                      role="checkbox"
                      aria-checked={row.checked}
                      aria-label={toggle + ' · ' + label}
                      title={toggle}
                      disabled={refreshing}
                      tabIndex={props.tabIndex}
                      onClick={() => void edit(row, 'toggle', index)}
                    >
                      {icon}
                    </button>
                  )}
                  <button
                    {...props}
                    aria-disabled={refreshing}
                    className="pick-row task-source"
                    title={label + ' · ' + (row.title || t('note.untitled'))}
                    onClick={() => {
                      if (!refreshing) onOpen(row)
                    }}
                    onKeyDown={(event) => {
                      props.onKeyDown(event)
                      if (
                        writable &&
                        event.key === ' ' &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.shiftKey &&
                        !isImeKey(event.nativeEvent)
                      ) {
                        event.preventDefault()
                        if (!event.repeat) void edit(row, 'toggle', index)
                      }
                    }}
                  >
                    {!writable && (
                      <span
                        aria-label={row.checked ? t('command.taskDone') : t('command.taskTodo')}
                        role="img"
                      >
                        {icon}
                      </span>
                    )}
                    <span className="pick-name">
                      <Marked text={label} pattern={pattern} />
                    </span>
                    {due && (
                      <span
                        className="task-date"
                        data-late={!row.checked && due < day ? '' : undefined}
                      >
                        {due === day ? t('command.taskToday') : due}
                        {remind && ' ' + remind}
                        {repeat && ' ↻'}
                      </span>
                    )}
                    <span className="pick-name">{row.title || t('note.untitled')}</span>
                  </button>
                  {writable && (
                    <button
                      className="tool tool-small"
                      title={t('command.taskSchedule')}
                      aria-label={t('command.taskSchedule') + ' · ' + label}
                      aria-expanded={open}
                      disabled={refreshing}
                      tabIndex={props.tabIndex}
                      onClick={() => expand(open ? undefined : formKey)}
                    >
                      <Icon name="notes.today" size="sm" />
                    </button>
                  )}
                </div>
                {writable && open && (
                  <TaskScheduleForm
                    text={row.text}
                    disabled={refreshing}
                    save={(change) => void edit(row, change, index)}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {page?.capped && (
        <p className="sheet-detail">
          {format(t('command.taskLimit'), { limit: String(SEARCH_LIMIT) })}
        </p>
      )}
      <div className="confirm-actions">
        {writable && !!page?.rows.length && (
          <span className="task-hint">{t('command.taskHint')}</span>
        )}
        <button className="button" disabled={saving} onClick={onClose}>
          {t('command.taskClose')}
        </button>
      </div>
    </dialog>
  )
}
