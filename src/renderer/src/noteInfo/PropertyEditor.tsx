import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { frontMatterEnd, frontMatterHead } from '../../../core/frontMatterHead'
import type { EditorHandle } from '../editor/handle'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'

interface Draft {
  value: string
  expected: string
}

export function PropertyEditor({
  markdown,
  editor,
  noteId,
}: {
  markdown: string
  editor: RefObject<EditorHandle | null>
  noteId: string
}) {
  const [draft, setDraft] = useState<Draft>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<'noteInfo.invalidProperties' | 'noteInfo.propertiesChanged'>()
  const message = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const restore = useRef(false)
  const editing = draft !== undefined
  useLayoutEffect(() => {
    if (editing) input.current?.focus()
    else if (restore.current) {
      trigger.current?.focus()
      restore.current = false
    }
  }, [editing])

  if (!draft) {
    const head = frontMatterHead(markdown)
    return (
      <button
        ref={trigger}
        className="button property-trigger"
        type="button"
        onClick={() => {
          setError(undefined)
          setDraft({
            value: head?.split(/\r?\n/).slice(1, -1).join('\n') ?? '',
            expected: markdown.slice(0, frontMatterEnd(markdown)),
          })
        }}
      >
        <Icon name={head ? 'mode.edit' : 'table.addProperty'} size="sm" />
        {t(head ? 'noteInfo.editProperties' : 'noteInfo.addProperties')}
      </button>
    )
  }

  const empty = !draft.value.trim()
  const remove = empty && !!draft.expected
  const close = () => {
    restore.current = true
    setDraft(undefined)
  }
  const save = async () => {
    if (saving || (empty && !remove)) return
    const handle = editor.current
    setSaving(true)
    try {
      const { propertyReplacement } = await import('../../../core/propertyWrite')
      if (!input.current?.isConnected) return
      const replacement = propertyReplacement(draft.expected, draft.value)
      if (replacement === null) {
        setError('noteInfo.invalidProperties')
      } else if (
        handle &&
        editor.current === handle &&
        handle.noteId === noteId &&
        (draft.expected === replacement || handle.replacePrefix?.(draft.expected, replacement))
      ) {
        close()
      } else {
        setError('noteInfo.propertiesChanged')
      }
    } catch {
      setError('noteInfo.invalidProperties')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div
      className="property-editor"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        event.preventDefault()
        if (!saving) close()
      }}
    >
      <textarea
        ref={input}
        aria-label={t('noteInfo.properties')}
        aria-invalid={error === 'noteInfo.invalidProperties'}
        aria-describedby={error ? message : undefined}
        placeholder={t('noteInfo.propertyExample')}
        value={draft.value}
        rows={5}
        readOnly={saving}
        spellCheck={false}
        onChange={(event) => {
          setError(undefined)
          setDraft({ ...draft, value: event.target.value })
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          event.preventDefault()
          if (!empty) void save()
        }}
      />
      {error ? (
        <p id={message} role="alert">
          {t(error)}
        </p>
      ) : null}
      <div className="property-actions">
        <button className="button" type="button" disabled={saving} onClick={close}>
          {t('dialog.cancel')}
        </button>
        <button
          className={remove ? 'button button-destructive property-remove' : 'button button-default'}
          type="button"
          disabled={saving || (empty && !remove)}
          onClick={() => void save()}
        >
          {t(remove ? 'noteInfo.removeProperties' : 'dialog.save')}
        </button>
      </div>
    </div>
  )
}
