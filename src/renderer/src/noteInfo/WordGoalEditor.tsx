import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { frontMatterEnd } from '../../../core/frontMatterHead'
import { GOAL_HEAD_CHARS, MAX_WORD_GOAL, wordGoal } from '../../../core/wordGoal'
import type { EditorHandle } from '../editor/handle'
import { formatNumber } from '../format'
import { currentLocale, format, t } from '../i18n'
import { Icon } from '../icons/Icon'

function parseGoal(raw: string) {
  const value = raw.trim().normalize('NFKC')
  if (!/^(?:\d+|\d{1,3}(?:[, _]\d{3})+)$/.test(value)) return null
  const goal = Number(value.replace(/[, _]/g, ''))
  return goal > 0 && goal <= MAX_WORD_GOAL ? goal : null
}

interface Draft {
  value: string
  expected: string
  removingAllowed: boolean
}

export function WordGoalEditor(props: {
  editor: RefObject<EditorHandle | null>
  noteId: string
  markdown: string
  words: number | undefined
}) {
  const { editor, noteId, markdown, words } = props
  const [draft, setDraft] = useState<Draft>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const row = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const restore = useRef(false)
  const editing = draft !== undefined
  const messageId = useId()
  const locale = currentLocale()
  const label = t('noteInfo.wordGoal')

  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    } else if (restore.current) {
      restore.current = false
      row.current?.focus()
    }
  }, [editing])

  if (!draft) {
    const goal = wordGoal(markdown.slice(0, GOAL_HEAD_CHARS))
    return (
      <button
        ref={row}
        type="button"
        className="note-info-row note-info-goal note-info-meter"
        onClick={() => {
          setFailed(false)
          setDraft({
            expected: markdown.slice(0, frontMatterEnd(markdown)),
            value: goal === null ? '' : String(goal),
            removingAllowed: goal !== null,
          })
        }}
      >
        <span className="note-info-icon">
          <Icon name="progress" size="sm" />
        </span>
        <span className="note-info-label">{label}</span>
        <span className="note-info-value">
          {goal !== null && words !== undefined ? (
            <progress
              className="note-info-meter-bar"
              value={Math.min(goal, words)}
              max={goal}
              aria-hidden="true"
            />
          ) : null}
          {goal === null ? t('noteInfo.setGoal') : formatNumber(goal, locale)}
        </span>
      </button>
    )
  }

  const value = parseGoal(draft.value)
  const close = () => {
    restore.current = true
    setDraft(undefined)
  }
  const save = async (goal: number | null) => {
    if (saving) return
    const handle = editor.current
    setSaving(true)
    try {
      const { wordGoalChange } = await import('../../../core/wordGoalWrite')
      if (!input.current) return
      if (handle && editor.current === handle && handle.noteId === noteId) {
        const change = wordGoalChange(handle.text(), goal)
        // Even an insertion needs a guard: the note may have acquired a header since editing began.
        if (
          change &&
          change.expected === draft.expected &&
          (change.expected === change.replacement ||
            handle.replacePrefix?.(change.expected, change.replacement))
        ) {
          close()
          return
        }
      }
      setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  const invalid = draft.value.trim() !== '' && value === null
  return (
    <div
      className="note-goal-editor"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        event.preventDefault()
        if (!saving) close()
      }}
    >
      <label>
        {label}
        <input
          ref={input}
          inputMode="numeric"
          className="settings-number"
          value={draft.value}
          readOnly={saving}
          aria-invalid={invalid}
          aria-describedby={failed || invalid ? messageId : undefined}
          onChange={(event) => {
            setFailed(false)
            setDraft({ ...draft, value: event.target.value })
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.key !== 'Enter') return
            event.preventDefault()
            event.stopPropagation()
            if (value !== null) void save(value)
          }}
        />
      </label>
      {failed || invalid ? (
        <p id={messageId} role="alert">
          {failed
            ? t('noteInfo.goalFailed')
            : format(t('noteInfo.goalRange'), { max: formatNumber(MAX_WORD_GOAL, locale) })}
        </p>
      ) : null}
      <div className="note-goal-actions">
        {draft.removingAllowed ? (
          <button
            type="button"
            className="button note-goal-remove"
            title={t('noteInfo.removeGoal')}
            aria-label={t('noteInfo.removeGoal')}
            disabled={saving}
            onClick={() => void save(null)}
          >
            <Icon name="trash" size="sm" />
          </button>
        ) : null}
        <button type="button" className="button" disabled={saving} onClick={close}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button button-default"
          disabled={saving || value === null}
          onClick={() => {
            if (value !== null) void save(value)
          }}
        >
          {t('dialog.save')}
        </button>
      </div>
    </div>
  )
}
