import type { ComponentProps } from 'react'
import { useAlertMenu } from '../editor/alertMenu'
import { NoteEditor } from '../NoteEditor'

/** The alert menu uses the editor's Markdown commands. Mount it with the editor that opens it. */
export function MainNoteEditor(props: Omit<ComponentProps<typeof NoteEditor>, 'showAlertMenu'>) {
  const showAlertMenu = useAlertMenu()
  return <NoteEditor {...props} showAlertMenu={showAlertMenu} />
}
