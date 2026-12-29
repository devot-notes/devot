import { useState } from 'react'
import type { BookRecord } from '../../../core'
import type { Core } from '../core-client'
import { LazyHistory } from '../LazyHistory'
import { useMenuEvent } from '../commands/dispatch'
const SHOW_HISTORY = 'devot:show-history'

function useHistoryMenu(open: () => void) {
  useMenuEvent('devot://show-history', SHOW_HISTORY, open)
}

/** The open note's revision history sheet, opened from the note's menu or the menu bar. */
export function useNoteHistory({
  core,
  editing,
  selected,
  updatedAt,
  inTrash,
  multiIds,
  title,
  books,
  select,
  applyToOpenNote,
}: {
  core: Core | undefined
  editing: boolean
  selected: string | undefined
  updatedAt: number | undefined
  inTrash: boolean
  multiIds: readonly string[] | undefined
  title: string
  books: BookRecord[]
  select: (id: string) => Promise<boolean>
  applyToOpenNote: (noteId: string, update: Uint8Array) => void
}) {
  const [history, setHistory] = useState<{ id: string; mergeRevisionId: string | undefined }>()
  const historyFor = history?.id
  const showHistory = async (id: string | undefined, mergeRevisionId?: string) => {
    if (!id || inTrash) return
    if (id !== selected) await select(id)
    setHistory({ id, mergeRevisionId })
  }
  useHistoryMenu(() => void (multiIds === undefined && showHistory(selected)))
  // The sheet belongs to the open note: another note or the Trash closes it
  // for good (also when opening the note failed).
  if (historyFor !== undefined && (historyFor !== selected || inTrash)) {
    setHistory(undefined)
  }
  const sheet =
    core && historyFor && historyFor === selected && !inTrash ? (
      <LazyHistory
        key={historyFor}
        mergeRevisionId={history?.mergeRevisionId}
        core={core}
        noteId={historyFor}
        updatedAt={updatedAt}
        title={title}
        books={books}
        onRestore={(update) => applyToOpenNote(historyFor, update)}
        onClose={() => setHistory(undefined)}
        readOnly={!editing}
      />
    ) : null
  return { showHistory, sheet }
}
