import type { LinkSource } from '../../../core/notes/types'
import { linkLine } from '../../../core/links'
import { useEffect, useRef, type RefObject } from 'react'
import type { LibraryTask, NoteSummary } from '../../../core/storage'
import { taskLocation } from '../../../core/taskSearch'
import type { EditorHandle } from '../editor/handle'

export type SourceTarget = LibraryTask | LinkSource

// Local saves update list dates without updating listed body versions. Check the
// persisted revision and the editor replica before moving the selection.
export function useSourceJump(
  target: SourceTarget | undefined,
  selected: string | undefined,
  busy: boolean,
  editor: RefObject<Pick<EditorHandle, 'noteId' | 'text' | 'goToLine'> | null>,
  read: (ids: readonly string[]) => Promise<Pick<NoteSummary, 'id' | 'bodyVersion' | 'bookId'>[]>,
) {
  const consumed = useRef<SourceTarget | undefined>(undefined)
  useEffect(() => {
    if (!target || consumed.current === target) return
    if (selected !== target.noteId) {
      consumed.current = target
      return
    }
    if (busy) return
    let current = true
    void read([target.noteId]).then(
      ([source]) => {
        if (!current) return
        consumed.current = target
        const handle = editor.current
        if (
          source?.id !== target.noteId ||
          source.bodyVersion !== target.bodyVersion ||
          source.bookId !== target.bookId ||
          handle?.noteId !== target.noteId
        )
          return
        const line =
          'targetId' in target
            ? linkLine(handle.text(), target.at, target.targetId)
            : taskLocation(target, handle.text())
        if (line !== undefined) handle.goToLine(line, 'center')
      },
      () => {
        if (current) consumed.current = target
      },
    )
    return () => {
      current = false
    }
  }, [target, selected, busy, editor, read])
}
