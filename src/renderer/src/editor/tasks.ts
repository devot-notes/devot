// Ticking a task in the preview changes the note: the mark between the
// brackets of `- [ ]` at the offset the preview gives (`data-task-at`).
import type { EditorState, Line, TransactionSpec } from '@codemirror/state'
import type { Tree } from '@lezer/common'

export const DUE_SUFFIX = /[ \t]@due\((\d{4}-\d\d-\d\d)(?: (\d\d:\d\d))?\)$/

export function beforeTaskBreak(line: Line, tree: Tree) {
  if (/[`$]/.test(line.text)) {
    const span = tree.resolve(line.to, 1).name
    if (span === 'InlineCode' || span === 'InlineMath') return null
  }
  const text = line.text.trimEnd()
  if (!text.endsWith('\\')) return text
  const before = text.slice(0, -1).trimEnd()
  // A saved suffix survives deleting the continuation. Only insert before a real break.
  return DUE_SUFFIX.test(before) ||
    (tree.resolve(line.to, -1).name === 'HardBreak' && text === line.text)
    ? before
    : text
}

/**
 * The change that ticks or unticks the task whose mark is at `at`, or null
 * when the text there is no longer a task's box or the note is read-only.
 */
export function taskToggle(
  state: EditorState,
  at: number,
  expected?: string,
): TransactionSpec | null {
  if (state.readOnly || !Number.isInteger(at) || at < 1 || at + 2 > state.doc.length) return null
  if (
    expected !== undefined &&
    (state.doc.length !== expected.length || state.doc.toString() !== expected)
  )
    return null
  const box = state.doc.sliceString(at - 1, at + 2)
  if (!/^\[[ xX]\]$/.test(box)) return null
  return {
    changes: { from: at, to: at + 1, insert: box[1] === ' ' ? 'x' : ' ' },
    userEvent: 'input.task',
  }
}
