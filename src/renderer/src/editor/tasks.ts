// Ticking a task in the preview changes the note: the mark between the
// brackets of `- [ ]` at the offset the preview gives (`data-task-at`).
import type { EditorState, Line, TransactionSpec } from '@codemirror/state'
import type { Tree } from '@lezer/common'

export const DUE_SUFFIX = /[ \t]@due\((\d{4}-\d\d-\d\d)(?: (\d\d:\d\d))?\)$/

export function beforeTaskBreak(line: Line, tree: Tree) {
  const hard = line.text.endsWith('\\') && tree.resolve(line.to, -1).name === 'HardBreak'
  return (hard ? line.text.slice(0, -1) : line.text).trimEnd()
}

/**
 * The change that ticks or unticks the task whose mark is at `at`, or null
 * when the text there is no longer a task's box or the note is read-only.
 */
export function taskToggle(state: EditorState, at: number): TransactionSpec | null {
  if (state.readOnly || !Number.isInteger(at) || at < 1 || at + 2 > state.doc.length) return null
  const box = state.doc.sliceString(at - 1, at + 2)
  if (!/^\[[ xX]\]$/.test(box)) return null
  return {
    changes: { from: at, to: at + 1, insert: box[1] === ' ' ? 'x' : ' ' },
    userEvent: 'input.task',
  }
}
