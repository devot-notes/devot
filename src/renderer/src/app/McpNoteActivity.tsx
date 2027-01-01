import { useEffect, useState } from 'react'
import { format, t } from '../i18n'
import { subscribeMcpActivity, type McpActivity } from '../mcpActivity'

const labels = {
  read: 'note.agentRead',
  updated: 'note.agentUpdated',
  created: 'note.agentCreated',
} as const

/** Keyed by the displayed note. A successful call says nothing about what the agent does next. */
export function McpNoteActivity({ noteId, history }: { noteId: string; history: () => void }) {
  const [recent, setRecent] = useState<McpActivity>()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = subscribeMcpActivity((event) => {
      if (event.noteId !== noteId) return
      setRecent(event)
      clearTimeout(timer)
      timer = setTimeout(() => setRecent(undefined), 6000)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [noteId])
  const message = recent ? format(t(labels[recent.action]), { client: recent.client }) : ''
  return (
    <div className="mcp-note-activity" role="status" data-tauri-drag-region="false">
      {recent?.action === 'updated' ? (
        <button type="button" title={t('noteMenu.history')} onClick={history}>
          {message}
        </button>
      ) : (
        message
      )}
    </div>
  )
}
