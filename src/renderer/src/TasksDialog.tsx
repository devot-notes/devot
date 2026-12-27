import { useSheetRows } from './sheetRows'
import { useEffect, useState } from 'react'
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

type Page = { rows: LibraryTask[]; capped: boolean }
export function TasksDialog({
  core,
  workspace,
  onOpen,
  onClose,
}: {
  core: Pick<Core, 'taskRows'>
  workspace: { id: string; name: string } | undefined
  onOpen: (row: LibraryTask) => void
  onClose: () => void
}) {
  const dialog = useModalDialog({ onCancel: onClose, followClose: true })
  const [state, setState] = useState<TaskState>('todo')
  const [value, setValue] = useState('')
  const term = value.trim()
  const [composing, setComposing] = useState(false)
  const [generation, reload] = useState(0)
  const [result, setResult] = useState<{
    term: string
    generation: number
    state: TaskState
    bookId: string | undefined
    page: Page | null
  }>()
  const bookId = workspace?.id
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
      const load = term ? core.taskRows(state, scope, term) : core.taskRows(state, scope)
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
  const refreshing = composing || result?.generation !== generation
  const pattern = searchPattern(term ? [term] : [])
  const keyOf = (row: LibraryTask) => row.noteId + ':' + row.at
  const rowProps = useSheetRows(page?.rows.map(keyOf) ?? [])
  return (
    <dialog {...dialog} className="sheet" aria-labelledby="tasks-title">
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
          onChange={(e) => setValue(e.currentTarget.value)}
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
          onChange={(e) => setState(e.target.value as TaskState)}
        >
          <option value="todo">{t('command.taskTodo')}</option>
          <option value="done">{t('command.taskDone')}</option>
          <option value="task">{t('command.taskAll')}</option>
        </Select>
      </div>
      {page === null ? (
        <p className="sheet-error" role="alert">
          {t('command.taskFailed')}{' '}
          <button className="button" onClick={() => reload((n) => n + 1)}>
            {t('command.taskRetry')}
          </button>
        </p>
      ) : !page || !page.rows.length ? (
        <p className="sheet-detail" role="status">
          {page ? t('command.taskEmpty') : t('command.taskLoading')}
        </p>
      ) : (
        <ul
          className="pick-list"
          data-sheet-list=""
          aria-busy={refreshing}
          aria-labelledby="tasks-title"
        >
          {page.rows.map((row) => (
            <li key={keyOf(row)}>
              <button
                {...rowProps(keyOf(row))}
                aria-disabled={refreshing}
                className="pick-row task-source"
                title={(row.excerpt ?? row.text) + ' · ' + (row.title || t('note.untitled'))}
                onClick={() => {
                  if (!refreshing) onOpen(row)
                }}
              >
                <span
                  aria-label={row.checked ? t('command.taskDone') : t('command.taskTodo')}
                  role="img"
                >
                  <Icon name={row.checked ? 'status.completed' : 'status.none'} size="sm" />
                </span>
                <span className="pick-name">
                  {row.text ? (
                    <Marked text={row.excerpt ?? row.text} pattern={pattern} />
                  ) : (
                    t('command.taskBlank')
                  )}
                </span>
                <span className="pick-name">{row.title || t('note.untitled')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {page?.capped && (
        <p className="sheet-detail">
          {format(t('command.taskLimit'), { limit: String(SEARCH_LIMIT) })}
        </p>
      )}
      <div className="confirm-actions">
        <button className="button" onClick={onClose}>
          {t('command.taskClose')}
        </button>
      </div>
    </dialog>
  )
}
