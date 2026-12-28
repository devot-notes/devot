import { useState, useLayoutEffect, useRef } from 'react'
import { taskDay, taskSchedule, type TaskSchedule, type TaskRepeat } from '../../core/taskSchedule'
import { Select } from './Select'
import { t } from './i18n'

export function TaskScheduleForm({
  text,
  disabled,
  save,
}: {
  text: string
  disabled: boolean
  save: (change: TaskSchedule) => void
}) {
  const form = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const initial = taskSchedule(text)
  const [due, setDue] = useState(initial.due ?? taskDay())
  const [repeat, setRepeat] = useState<TaskRepeat | ''>(initial.repeat ?? '')
  const [remind, setRemind] = useState(initial.remind ?? '')
  return (
    <form
      ref={form}
      className="task-schedule"
      onSubmit={(e) => {
        e.preventDefault()
        if (due && !disabled)
          save({ due, repeat: repeat || undefined, remind: remind || undefined })
      }}
    >
      <label>
        {t('command.taskDue')}
        <input
          required
          type="date"
          className="find-field"
          min="1000-01-01"
          max="9999-12-31"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
      </label>
      <label>
        {t('command.taskRepeat')}
        <Select value={repeat} onChange={(e) => setRepeat(e.target.value as TaskRepeat | '')}>
          <option value="">{t('command.taskOnce')}</option>
          <option value="daily">{t('command.taskDaily')}</option>
          <option value="weekly">{t('command.taskWeekly')}</option>
          <option value="monthly">{t('command.taskMonthly')}</option>
        </Select>
      </label>
      <label>
        {t('command.taskRemind')}
        <input
          type="time"
          className="find-field"
          value={remind}
          onChange={(e) => setRemind(e.target.value)}
        />
      </label>
      {initial.due && (
        <button className="button" type="button" disabled={disabled} onClick={() => save({})}>
          {t('command.taskClear')}
        </button>
      )}
      <button className="button" disabled={disabled || !due}>
        {t('command.taskSave')}
      </button>
      {repeat && <span className="task-hint">{t('command.taskRepeatHint')}</span>}
    </form>
  )
}
