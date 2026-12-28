import { NOTES_LOADED } from '../externalChanges'
import { useEffect, useMemo, useState } from 'react'
import type { NoteSummary, LibraryTask } from '../../../core/storage'
import { taskDay, taskLabelText, taskSchedule } from '../../../core/taskSchedule'
import type { Core } from '../core-client'
import { useModalDialog } from '../modalDialog'
import { localStore } from '../localStore'
import { t } from '../i18n'
import { Select } from '../Select'
import { Files } from './Files'
import { captureParts, deskNotes, type Page } from './model'
import './desk.css'

const labels = {
  today: 'desk.today',
  inbox: 'desk.inbox',
  recent: 'desk.recent',
  revisit: 'desk.revisit',
  files: 'desk.files',
} as const
const pages = Object.keys(labels) as Page[]
const preference = 'devot.desk.home'
function home(scoped: boolean): Page {
  try {
    const stored = localStore()?.getItem(preference)
    return pages.find((p) => p === stored && (!scoped || p !== 'inbox')) ?? 'today'
  } catch {
    return 'today'
  }
}
interface Props {
  drafts: Map<string, string>
  core: Core
  initial: 'home' | 'files'
  notes: readonly NoteSummary[]
  books: { id: string; name: string }[]
  scope: readonly string[] | undefined
  workspace: { id: string; name: string } | undefined
  editing: boolean
  refresh: () => Promise<unknown>
  apply: (id: string, update: Uint8Array) => void
  close: () => void
  open: (id: string) => void
  today: () => void
  tasks: () => void
  source: (row: LibraryTask) => void
}

export function Desk({
  drafts,
  core,
  initial,
  notes,
  books,
  scope,
  workspace,
  editing,
  refresh,
  apply,
  close,
  open,
  today,
  tasks,
  source,
}: Props) {
  const [start, setStart] = useState(() => home(!!scope))
  const [page, setPage] = useState<Page>(initial === 'files' ? 'files' : start)
  const key = workspace?.id ?? ''
  const [draft, updateDraft] = useState(() => drafts.get(key) ?? '')
  function setDraft(text: string) {
    updateDraft(text)
    if (text) drafts.set(key, text)
    else drafts.delete(key)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [limit, setLimit] = useState(30)
  const [result, setAgenda] = useState<{ day: string; generation: number; rows: LibraryTask[] }>()
  const [generation, reload] = useState(0)
  const [day, setDay] = useState(taskDay)
  const agenda = result?.day === day && result.generation === generation ? result.rows : undefined
  const [readFailed, setReadFailed] = useState(false)
  const dialog = useModalDialog({ busy, onCancel: close, followClose: true, returnFocus: 'opener' })
  const visible = useMemo(() => deskNotes(notes, scope, page), [notes, scope, page])
  const bookId = workspace?.id
  useEffect(() => {
    if (page !== 'today') return
    const timer = setInterval(() => setDay(taskDay()), 60000)
    let stale = false
    const sync = () => {
      stale = true
      reload((n) => n + 1)
    }
    window.addEventListener(NOTES_LOADED, sync)
    const filter = bookId ? { bookId, filter: null } : undefined
    void Promise.all([
      core.taskRows('todo', filter, undefined, 'overdue'),
      core.taskRows('todo', filter, undefined, 'today'),
    ]).then(
      ([late, current]) => {
        if (stale) return
        setReadFailed(false)
        setAgenda({
          day,
          generation,
          rows: [
            ...current.rows.sort((a, b) =>
              (taskSchedule(a.text).remind ?? '99').localeCompare(
                taskSchedule(b.text).remind ?? '99',
              ),
            ),
            ...late.rows.sort((a, b) => a.text.localeCompare(b.text)),
          ],
        })
      },
      () => {
        if (!stale) setReadFailed(true)
      },
    )
    return () => {
      stale = true
      window.removeEventListener(NOTES_LOADED, sync)
      clearInterval(timer)
    }
  }, [page, day, core, bookId, generation])
  async function change(action: () => Promise<void>) {
    if (busy || !editing) return
    setBusy(true)
    setError(false)
    try {
      await action()
      await refresh()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
      reload((n) => n + 1)
    }
  }
  const capture = () =>
    change(async () => {
      const [title, body] = captureParts(draft)
      await core.capture(title, body, bookId ?? null)
      setDraft('')
      setPage(bookId ? 'recent' : 'inbox')
      setLimit(30)
    })
  return (
    <dialog {...dialog} className="sheet desk" aria-labelledby="desk-title">
      <div className="desk-row">
        <h2 className="sheet-title pick-name" id="desk-title">
          {t('desk.title')}
          {workspace && ' · ' + workspace.name}
        </h2>
        <button type="button" className="button" disabled={busy} onClick={close}>
          {t('command.taskClose')}
        </button>
      </div>
      <div className="desk-row desk-nav">
        {pages
          .filter((p) => !scope || p !== 'inbox')
          .map((p) => (
            <button
              key={p}
              className="button"
              aria-pressed={page === p}
              onClick={() => {
                setPage(p)
                setLimit(30)
              }}
            >
              {t(labels[p])}
            </button>
          ))}
      </div>
      {editing && page !== 'files' && (
        <form
          className="desk-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim()) void capture()
          }}
        >
          <textarea
            rows={2}
            className="find-field"
            disabled={busy}
            aria-label={t('desk.capture')}
            placeholder={t('desk.prompt')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <button type="submit" className="button" disabled={!draft.trim() || busy}>
            {t('desk.capture')}
          </button>
        </form>
      )}
      {error && (
        <p className="sheet-error" role="alert">
          {t('desk.failed')}
        </p>
      )}
      <div className="desk-body" key={page}>
        {page === 'files' ? (
          <Files notes={visible} open={open} />
        ) : (
          <>
            {page === 'today' && (
              <>
                <div className="desk-row">
                  <strong className="pick-name">{day}</strong>
                  {!scope && (
                    <button type="button" className="button" disabled={busy} onClick={today}>
                      {t('sidebar.today')}
                    </button>
                  )}
                  <button type="button" className="button" disabled={busy} onClick={tasks}>
                    {t('command.tasks')}
                  </button>
                </div>
                {readFailed ? (
                  <button className="button" onClick={() => reload((n) => n + 1)}>
                    {t('graph.retry')}
                  </button>
                ) : agenda?.length === 0 ? (
                  <p className="desk-caption">{t('desk.clear')}</p>
                ) : (
                  agenda?.slice(0, limit).map((row) => {
                    const due = taskSchedule(row.text).due
                    return (
                      <div className="desk-row" key={row.noteId + '-' + row.at}>
                        {editing && (
                          <input
                            type="checkbox"
                            checked={false}
                            aria-label={t('desk.complete') + ' ' + taskLabelText(row.text)}
                            disabled={busy}
                            onChange={() =>
                              void change(async () => {
                                apply(row.noteId, await core.editTask(row, 'toggle'))
                                await core.flush()
                              })
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="pick-row task-source"
                          disabled={busy}
                          onClick={() => source(row)}
                        >
                          <span className="pick-name" dir="auto">
                            {taskLabelText(row.text)}
                          </span>
                          <span className="pick-name desk-caption" dir="auto">
                            {row.title || t('note.untitled')}
                          </span>
                          <span className="desk-caption" data-overdue={due && due < day}>
                            {due}
                          </span>
                        </button>
                      </div>
                    )
                  })
                )}
                {agenda && agenda.length > limit && (
                  <button className="button" onClick={() => setLimit((n) => n + 30)}>
                    {t('desk.more')}
                  </button>
                )}
                <h3>{t('desk.recent')}</h3>
              </>
            )}
            {page === 'inbox' && <p className="desk-caption">{t('desk.unfiled')}</p>}
            {page === 'revisit' && <p className="desk-caption">{t('desk.oldest')}</p>}
            {!visible.length && <p className="desk-caption">{t('desk.empty')}</p>}
            {visible.slice(0, page === 'today' ? 5 : limit).map((note) => (
              <div key={note.id} className="desk-row">
                <button
                  type="button"
                  className="pick-row task-source"
                  disabled={busy}
                  onClick={() => open(note.id)}
                >
                  <span dir="auto" className="pick-name">
                    {note.title || t('note.untitled')}
                  </span>
                  <span className="desk-caption">
                    {new Date(note.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                {page === 'inbox' && editing && books.length > 0 && (
                  <Select
                    value=""
                    disabled={busy}
                    aria-label={t('desk.file') + ' ' + note.title}
                    onChange={(e) => {
                      const id = e.target.value
                      if (id)
                        void change(async () => {
                          await core.setBook(note.id, id)
                          await core.flush()
                        })
                    }}
                  >
                    <option value="" disabled>
                      {t('desk.file')}
                    </option>
                    {books.map((book) => (
                      <option value={book.id} key={book.id}>
                        {book.name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            ))}
            {page !== 'today' && visible.length > limit && (
              <button className="button" onClick={() => setLimit((n) => n + 30)}>
                {t('desk.more')}
              </button>
            )}
          </>
        )}
      </div>
      {start !== page && (
        <button
          className="button"
          onClick={() => {
            try {
              localStore()?.setItem(preference, page)
              setStart(page)
            } catch {
              setError(true)
            }
          }}
        >
          {t('desk.default')}
        </button>
      )}
    </dialog>
  )
}
