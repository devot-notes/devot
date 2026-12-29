import { useLayoutEffect, useRef, useState } from 'react'
import { errorCode } from '../../../core/errors'
import type { Core } from '../core-client'
import { format, t } from '../i18n'
import type { UnlinkedMention } from './NoteInfoCard'

type Previous = { id: string; name: string; version: number }

export function useMentionEdits(
  core: Core,
  target: string,
  mentions: readonly UnlinkedMention[] | undefined,
  refresh: (linked?: string) => void,
) {
  const [linking, setLinking] = useState<string>()
  const [previous, setPrevious] = useState<Previous>()
  const [failure, setFailure] = useState<'link' | 'undo'>()
  const [owner, setOwner] = useState({ core, target })
  if (owner.core !== core || owner.target !== target) {
    setOwner({ core, target })
    setLinking(undefined)
    setPrevious(undefined)
    setFailure(undefined)
  }
  const active = useRef<typeof owner | undefined>(undefined)
  useLayoutEffect(
    () => () => {
      if (active.current === owner) active.current = undefined
    },
    [owner],
  )

  async function change(id: string, undo?: Previous) {
    if (active.current) return
    const row = mentions?.find((n) => n.id === id)
    const check = row?.check
    if (!undo && !check) return
    const ticket = owner
    active.current = ticket
    setLinking(id)
    setFailure(undefined)
    try {
      if (undo) await core.undoMention(id, target, undo.version)
      else await core.linkMention(id, target, check)
      if (active.current !== ticket) return
      setPrevious(
        !undo && check
          ? { id, version: check.bodyVersion, name: row?.name || t('note.untitled') }
          : undefined,
      )
      refresh(undo ? undefined : id)
    } catch (e: unknown) {
      if (active.current !== ticket) return
      console.warn('W_MENTION_LINK_FAILED', id, errorCode(e))
      setFailure(undo ? 'undo' : 'link')
      if (undo) setPrevious(undefined)
      refresh()
    } finally {
      if (active.current === ticket) {
        active.current = undefined
        setLinking(undefined)
      }
    }
  }
  const notice =
    failure === 'undo' ? (
      <p role="alert" className="note-info-empty">
        {t('noteInfo.undoMentionFailed')}
      </p>
    ) : previous ? (
      <div className="note-info-undo note-info-empty" role="status">
        <span>{format(t('noteInfo.linkedIn'), { note: previous.name })}</span>
        <button
          type="button"
          className="frontmatter-apply"
          disabled={linking !== undefined}
          onClick={(event) => {
            // The undo action disappears after saving. Keep the keyboard in this section.
            if (document.activeElement === event.currentTarget)
              event.currentTarget
                .closest('.note-info-section')
                ?.querySelector<HTMLButtonElement>('.note-info-caption')
                ?.focus()
            void change(previous.id, previous)
          }}
        >
          {t('editorMenu.undo')}
        </button>
      </div>
    ) : null
  return { linking, linkFailed: failure === 'link', link: (id: string) => void change(id), notice }
}
