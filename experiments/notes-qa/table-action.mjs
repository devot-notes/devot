// Use one immutable, short-lived state per explicit command. No EditorView,
// second author, background parser or command work on ordinary keystrokes.
import { EditorState } from '@codemirror/state'
import { noteMarkdown } from '../../src/renderer/src/editor/markdown.ts'
import { TABLE_COMMANDS } from '../../src/renderer/src/editor/tableCommands.ts'

function point(doc, offset) {
  const row = doc.lineAt(offset)
  return { line: row.number - 1, column: offset - row.from }
}

export function tableAction(text, selections, id) {
  // This synchronous QA adapter is for ordinary tables. Large documents retain
  // their native source editor. No parsing their entire contents on a keystroke.
  if (text.length > 256 * 1024 || selections.length !== 1 || !Object.hasOwn(TABLE_COMMANDS, id))
    return null
  const { anchor, head } = selections[0]
  if (anchor.line !== head.line || anchor.column !== head.column) return null
  const start = EditorState.create({ doc: text, extensions: [noteMarkdown] })
  const row = start.doc.line(head.line + 1)
  if (head.column > row.length || head.column < 0) return null
  const state = start.update({ selection: { anchor: row.from + head.column } }).state
  const spec = TABLE_COMMANDS[id](state)
  if (!spec) return null
  const tx = state.update(spec)
  const edits = []
  tx.changes.iterChanges((from, to, _a, _b, insert) => {
    edits.push({
      range: { start: point(state.doc, from), end: point(state.doc, to) },
      text: insert.toString(),
    })
  })
  const target = tx.newSelection.main
  return {
    edits,
    selection: { anchor: point(tx.newDoc, target.anchor), head: point(tx.newDoc, target.head) },
    expected: tx.newDoc.toString(),
  }
}
