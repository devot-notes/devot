import { useEffect, useState } from 'react'

type Listener = (notes?: readonly string[]) => void
const listeners = new Set<Listener>()

// History can change without a new updatedAt (a delayed snapshot, compaction or a peer merge).
export const historyChanged: Listener = (notes) => {
  for (const notify of listeners) notify(notes)
}

export function useHistoryRefresh(noteId: string | undefined) {
  const state = useState(0)
  const refresh = state[1]
  useEffect(() => {
    if (!noteId) return
    const receive: Listener = (notes) => {
      if (!notes || notes.includes(noteId)) refresh((n) => n + 1)
    }
    listeners.add(receive)
    return () => {
      listeners.delete(receive)
    }
  }, [noteId, refresh])
  return state
}
