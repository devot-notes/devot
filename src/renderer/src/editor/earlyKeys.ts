import { deleteCharBackward } from '@codemirror/commands'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { registerEditorReplay, type EarlyKey } from '../earlyInput'

export {
  collectEarlyKeys,
  earlyKeys,
  earlyKeysKeptForAnother,
  earlyKeysWaiting,
  startEarlyKeys,
  takeEarlyKeys,
  type EarlyKey,
  type EarlyKeysEnv,
  type EarlyKeysTicket,
} from '../earlyInput'

/** Types `keys` into the editor as if they had been pressed there. */
export function replayEarlyKeys(view: EditorView, keys: readonly EarlyKey[]): void {
  let text = ''
  const flush = () => {
    if (text) view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.type' })
    text = ''
  }
  for (const { key, shift } of keys) {
    if (key.length === 1) {
      text += key
      continue
    }
    flush()
    const event = new KeyboardEvent('keydown', { key, shiftKey: shift, cancelable: true })
    if (runScopeHandlers(view, event, 'editor')) continue
    if (key === 'Backspace') deleteCharBackward(view)
    else text += key === 'Enter' ? '\n' : '\t'
  }
  flush()
}

// Loaded with the editor. Both halves share the window's pending keys, even across the first import.
registerEditorReplay((field, keys) => {
  const view = EditorView.findFromDOM(field)
  if (!view) return false
  if (keys.length) replayEarlyKeys(view, keys)
  return true
})
