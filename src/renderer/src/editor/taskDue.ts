import { syntaxTree } from '@codemirror/language'
import type { EditorState, TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view'
import { t } from '../i18n'
import { taskMarkOn } from './lineCommands'
import { beforeTaskBreak, DUE_SUFFIX } from './tasks'

export function taskAtCaret(state: EditorState) {
  if (state.readOnly || !state.selection.main.empty) return null
  const line = state.doc.lineAt(state.selection.main.head)
  const mark = taskMarkOn(state, line)
  if (mark === null || state.sliceDoc(mark, mark + 1) !== ' ') return null
  const text = beforeTaskBreak(line, syntaxTree(state))
  if (text === null) return null
  const due = DUE_SUFFIX.exec(text)
  const to = line.from + text.length
  return { from: to - (due?.[0].length ?? 0), to, date: due?.[1] ?? '', time: due?.[2] ?? '' }
}

export type TaskDue = NonNullable<ReturnType<typeof taskAtCaret>>

export function dueChange({ from, to }: TaskDue, date: string, time: string): TransactionSpec {
  const insert = date ? ` @due(${date}${time ? ' ' + time : ''})` : ''
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: 'input.task',
  }
}

function showDue(view: EditorView) {
  const { state } = view
  const task = taskAtCaret(state)
  if (!task) return false
  void import('./TaskDueDialog').then(({ openTaskDue }) => {
    if (view.dom.isConnected && view.state.doc === state.doc) openTaskDue(view, task)
  })
  return true
}

class DueButton extends WidgetType {
  constructor(private readonly editing: boolean) {
    super()
  }

  override ignoreEvent(event: Event) {
    return !(event instanceof KeyboardEvent && event.key === 'F2')
  }

  override toDOM(view: EditorView) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cm-task-due'
    const label = this.editing ? t('editor.editDueDate') : t('editor.dueDate')
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-keyshortcuts', 'F2')
    button.title = label + ' (F2)'
    button.setAttribute('aria-haspopup', 'dialog')
    button.onmousedown = (e) => e.preventDefault()
    button.onclick = () => showDue(view)
    return button
  }
}

const add = Decoration.widget({ widget: new DueButton(false), side: 1 })
const edit = Decoration.widget({ widget: new DueButton(true), side: 1 })
export const taskDue = [
  keymap.of([{ key: 'F2', run: showDue }]),
  EditorView.decorations.of((view) => {
    const task = taskAtCaret(view.state)
    if (!task) return Decoration.none
    const button = task.date ? edit : add
    return Decoration.set(button.range(view.state.doc.lineAt(task.to).to))
  }),
]
