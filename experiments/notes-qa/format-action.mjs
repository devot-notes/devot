import { commandStart } from './command-window.mjs'
import { EditorState } from '@codemirror/state'
import { noteMarkdown } from '../../src/renderer/src/editor/markdown.ts'
import { FORMAT_COMMANDS } from '../../src/renderer/src/editor/formats.ts'
import { context } from '../../src/renderer/src/editor/formatContext.ts'
import { toggleTaskAtCaret } from '../../src/renderer/src/editor/lineCommands.ts'
import { maxSource } from './source-actions.mjs'

// Fixed QA subset of commands/registry.ts. Never resolve a command by
// indexing a caller-supplied object, and never load slash extensions.
export const formats = [
  ['bold', 'Bold', 'mod+b'],
  ['italic', 'Italic', 'mod+i'],
  ['code', 'Inline code', 'mod+alt+e'],
  ['strikethrough', 'Strikethrough', 'mod+u'],
  ['heading1', 'Heading 1', 'mod+1'],
  ['heading2', 'Heading 2', 'mod+2'],
  ['heading3', 'Heading 3', 'mod+3'],
  ['heading4', 'Heading 4', 'mod+4'],
  ['heading5', 'Heading 5', 'mod+alt+5'],
  ['heading6', 'Heading 6', 'mod+alt+6'],
  ['bulletList', 'Bullet list', 'mod+shift+l'],
  ['numberedList', 'Numbered list', 'mod+shift+o'],
  ['taskList', 'Task list', 'mod+shift+t'],
  ['toggleTask', 'Toggle task', ''],
  ['quote', 'Block quote', "mod+'"],
  ['codeBlock', 'Code block', 'mod+shift+c'],
].map(([id, label, key]) => ({
  id,
  label,
  key,
  hint: key.replace('mod+', '⌘').replace('alt+', '⌥').replace('shift+', '⇧').toUpperCase(),
}))

function point(doc, at, rowBase = 0) {
  const line = doc.lineAt(at)
  return { line: rowBase + line.number - 1, column: at - line.from }
}

// Only keep the most recent explicit command's state, never a global
// cache or parser work on the typing path. Equal source text also permits an exact
// Undo without re-parsing, independent of checkpoint or Yjs identity.
export function formatter(offset, readConfirmed) {
  let last
  let base = 0
  let prior
  function forSelection(buffer, selections) {
    if (!buffer || buffer.length > maxSource || selections.length !== 1) return null
    const { anchor, head } = selections[0]
    const a = offset(anchor),
      h = offset(head)
    const text = readConfirmed()
    // The open palette has usually proved this exact boundary already.
    // Reusing it requires the full source and both directed positions,
    // including after Undo. Comparing only a tail would miss open fences.
    if (
      last &&
      prior === text &&
      base + last.selection.main.anchor === a &&
      base + last.selection.main.head === h
    )
      return last
    const start = commandStart(text, Math.min(a, h))
    const selection = { anchor: a - start, head: h - start }
    if (!last || base !== start || text !== prior) {
      last = EditorState.create({
        doc: start ? buffer.slice(start) : buffer,
        selection,
        extensions: [noteMarkdown],
      })
      base = start
      prior = text
    } else if (
      selection.anchor !== last.selection.main.anchor ||
      selection.head !== last.selection.main.head
    )
      last = last.update({ selection }).state
    return last
  }
  return {
    // Like the shipping view's background syntax work, but only while a
    // visible palette needs this selection. This cannot dispatch an edit.
    prepare(buffer, selections) {
      const state = forSelection(buffer, selections)
      if (!state) return null
      return () => !!context(state, 6)
    },
    format(buffer, selections, id) {
      if (!formats.some((item) => item.id === id)) return null
      const state = forSelection(buffer, selections)
      if (!state) return null
      if (!context(state)) return { incomplete: true }
      let spec
      if (id === 'toggleTask') {
        // This one shipping command reads state and dispatches its spec to a
        // view. Capture only that transaction, after confirming full context.
        // An extended syntax tree becomes visible to syntaxTree() on a
        // state update. Never check a box against the initial partial tree.
        toggleTaskAtCaret({
          state: state.update({}).state,
          dispatch: (change) => {
            spec = change
          },
        })
      } else spec = FORMAT_COMMANDS[id](state)
      if (!spec) return null
      const tx = state.update(spec)
      if (!tx.docChanged || tx.newSelection.ranges.length !== 1) return null
      if (base + tx.newDoc.length > maxSource) return { overflow: true }
      const rowBase = buffer.lineAt(base).number - 1
      const edits = []
      tx.changes.iterChanges((from, to, _a, _b, insert) => {
        edits.push({
          range: { start: point(buffer, base + from), end: point(buffer, base + to) },
          text: insert.toString(),
        })
      })
      const target = tx.newSelection.main
      return {
        edits,
        expected: prior.slice(0, base) + tx.newDoc.toString(),
        selection: {
          anchor: point(tx.newDoc, target.anchor, rowBase),
          head: point(tx.newDoc, target.head, rowBase),
        },
      }
    },
  }
}
