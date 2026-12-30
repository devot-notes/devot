import type { EditorView } from '@codemirror/view'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { invoke } from '../ipc'
import { useModalDialog } from '../modalDialog'
import { dueChange, type TaskDue } from './taskDue'

function TaskDueDialog({
  task,
  save,
  close,
}: {
  task: TaskDue
  save: (date: string, time: string) => boolean
  close: () => void
}) {
  const [date, setDate] = useState(task.date)
  const [time, setTime] = useState(task.time)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useModalDialog({ onCancel: close, returnFocus: 'none', busy, followClose: true })
  function apply(day: string, at: string) {
    if (!save(day, at)) setError(t('editor.taskChanged'))
  }
  async function submit() {
    if (busy || !date) return
    if (time) {
      const when = new Date(date + 'T' + time)
      if (!(when.getTime() > Date.now()) || when.getHours() !== Number(time.slice(0, 2))) {
        setError(t('editor.reminderFuture'))
        return
      }
      setBusy(true)
      const allowed = await invoke<boolean>('task_reminders_allow').catch(() => false)
      setBusy(false)
      if (!allowed) {
        setError(t('editor.reminderDenied'))
        return
      }
    }
    apply(date, time)
  }
  return (
    <dialog {...dialog} className="link-dialog task-dialog" aria-labelledby="task-dialog-title">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <h2 className="link-dialog-title" id="task-dialog-title">
          <Icon name="phone.calendar" size="sm" />
          {t('editor.dueDate')}
        </h2>
        <div className="link-dialog-fields">
          <input
            className="link-dialog-field"
            type="date"
            max="9999-12-31"
            required
            disabled={busy}
            aria-label={t('editor.dueDate')}
            value={date}
            onChange={(e) => {
              setDate(e.target.value)
              setError('')
            }}
          />
          <label>
            {t('editor.reminderTime')}
            <input
              className="link-dialog-field"
              type="time"
              disabled={busy}
              value={time}
              onChange={(e) => {
                setTime(e.target.value)
                setError('')
              }}
            />
          </label>
          {error ? <span role="alert">{error}</span> : <span>{t('editor.reminderHint')}</span>}
        </div>
        <div className="link-dialog-actions">
          {task.date && (
            <button
              type="button"
              className="link-dialog-button"
              disabled={busy}
              onClick={() => apply('', '')}
            >
              {t('editor.clearDue')}
            </button>
          )}
          <button type="button" className="link-dialog-button" disabled={busy} onClick={close}>
            {t('dialog.cancel')}
          </button>
          <button
            type="submit"
            className="link-dialog-button link-dialog-insert"
            disabled={busy || !date}
          >
            {t('dialog.save')}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function openTaskDue(view: EditorView, task: TaskDue) {
  const doc = view.state.doc
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const close = () =>
    queueMicrotask(() => {
      root.unmount()
      host.remove()
      if (view.dom.isConnected) view.focus()
    })
  root.render(
    <TaskDueDialog
      task={task}
      close={close}
      save={(date, time) => {
        if (!view.dom.isConnected || view.state.readOnly || view.state.doc !== doc) return false
        view.dispatch(dueChange(task, date, time))
        close()
        return true
      }}
    />,
  )
}
