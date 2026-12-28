import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { NoteSummary } from '../../../core'
import type { Core } from '../core-client'
import { displayTitle } from '../headlines'
import { headline } from '../../../core/extract'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { usePaneResize } from '../paneResize'
import { referenceWidth } from './noteTabs'
import { Preview } from '../preview/Preview'
import type { NoteTabs } from './useNoteTabs'

export function NoteReference({
  core,
  note,
  tabs,
  onOpenNote,
  split,
  inspectorWidth,
}: {
  core: Core
  note: NoteSummary
  tabs: NoteTabs
  onOpenNote: (id: string) => void
  split: boolean
  inspectorWidth: number
}) {
  const [body, setBody] = useState<string | null>()
  const { id, bodyVersion } = note
  useEffect(() => {
    let current = true
    core.read(id).then(
      (record) => {
        if (current) setBody(record.bodyMd)
      },
      () => {
        if (current) setBody(null)
      },
    )
    return () => {
      current = false
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A peer save changes the version without changing the ID.
  }, [core, id, bodyVersion])
  const ref = useRef<HTMLElement>(null)
  const [room, setRoom] = useState(() => window.innerWidth)
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement
    if (!parent) return
    const measure = () => setRoom(parent.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])
  const { width, edge } = usePaneResize({
    key: tabs.key + '.width',
    leading: true,
    ...referenceWidth(room, inspectorWidth, split),
  })
  return (
    <aside
      className="note-reference"
      aria-label={t('noteMenu.reference')}
      ref={ref}
      style={{ width }}
    >
      <div className="inspector-resize" aria-label={t('noteMenu.resize')} {...edge} />
      <div className="note-reference-header">
        <strong>{displayTitle(note.title, body ? headline(body) : undefined)}</strong>
        <button type="button" className="button" onClick={() => tabs.activate(id)}>
          {t('noteMenu.swap')}
        </button>
        <button
          type="button"
          className="note-tab-action"
          aria-label={t('noteMenu.closeReference')}
          onClick={tabs.closeReference}
        >
          <Icon name="tag.remove" size="xs" />
        </button>
      </div>
      {body === null ? (
        <p role="alert">{t('noteWindow.unavailable')}</p>
      ) : body !== undefined ? (
        <Preview core={core} markdown={body} noteId={id} onOpenNote={onOpenNote} />
      ) : null}
    </aside>
  )
}
