import { useSheetRows } from './sheetRows'
import { useEffect, useState } from 'react'
import { SEARCH_LIMIT } from '../../core/search'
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
  const [generation, reload] = useState(0)
  const [result, setResult] = useState<{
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
      if (current) setResult({ generation, state, bookId, page })
    }
    void core
      .taskRows(state, bookId ? { bookId, filter: null } : undefined)
      .then(receive, () => receive(null))
    return () => {
      current = false
      window.removeEventListener(NOTES_LOADED, refresh)
    }
  }, [core, state, bookId, generation])
  const page =
    result?.state === state &&
    result.bookId === bookId &&
    (result.page || result.generation === generation)
      ? result.page
      : undefined
  const refreshing = result?.generation !== generation
  const keyOf = (row: LibraryTask) => row.noteId + ':' + row.at
  const rowProps = useSheetRows(page?.rows.map(keyOf) ?? [])
  return (
    <dialog {...dialog} className="sheet" aria-labelledby="tasks-title">
      <h2 id="tasks-title" className="sheet-title">
        {t('command.tasks')}
        {workspace && <> · {workspace.name}</>}
      </h2>
      <div className="sheet-detail">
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
                title={row.text + ' · ' + (row.title || t('note.untitled'))}
                onClick={() => {
                  if (!refreshing) onOpen(row)
                }}
              >
                <span
                  aria-label={row.checked ? t('command.taskDone') : t('command.taskTodo')}
                  role="img"
                >
                  {row.checked ? '☑' : '☐'}
                </span>
                <span className="pick-name">{row.text || t('command.taskBlank')}</span>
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
