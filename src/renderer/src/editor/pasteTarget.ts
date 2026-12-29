import type { EditorView } from '@codemirror/view'
import { ySyncFacet } from 'y-codemirror.next'
import { editorComposes } from '../ime'

const editable = (view: EditorView) =>
  view.dom.isConnected && !view.state.readOnly && !editorComposes(view)

// A clipboard read or format conversion can outlive the selection, even
// the note. Two empty notes can share CodeMirror's empty text object.
export function pasteTarget(view: EditorView) {
  if (!editable(view)) return null
  const before = view.state
  return () => {
    const { state } = view
    if (
      !editable(view) ||
      state.facet(ySyncFacet) !== before.facet(ySyncFacet) ||
      state.doc !== before.doc ||
      !state.selection.eq(before.selection)
    )
      return null
    return state
  }
}
