import { useState, type RefObject } from 'react'
import type { EditorHandle } from './editor/handle'
import type { ViewedImage } from './ImageViewer'
import { useStable } from './stable'

type Opener = Pick<EditorHandle, 'text' | 'appendBlock' | 'noteId'>
export interface PdfNote {
  read: () => string | null
  append?: (expected: string, block: string) => boolean
}

// Commands in a modal may outlive a window's note, replica or edit access.
export function useImageViewer(
  editor: RefObject<Opener | null>,
  noteId: string | undefined,
  editable: boolean,
) {
  const [image, show] = useState<ViewedImage | null>(null)
  const available = useStable(
    (origin: Opener, write: boolean) =>
      origin === editor.current && origin.noteId === noteId && (!write || editable),
  )
  const open = useStable((next: ViewedImage | null) => {
    const origin = editor.current
    if (!next || !('pdfId' in next) || !origin || !available(origin, false)) {
      show(next)
      return
    }
    const note: PdfNote = {
      read: () => (available(origin, false) ? origin.text() : null),
    }
    if (origin.appendBlock && editable) {
      note.append = (expected, block) =>
        available(origin, true) && origin.appendBlock!(expected, block)
    }
    show({ ...next, note })
  })
  return [image, open] as const
}
