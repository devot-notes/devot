import { history, undo } from '@codemirror/commands'
import { EditorState, StateEffect, type Transaction, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { YSyncConfig, ySyncFacet } from 'y-codemirror.next'
import * as Y from 'yjs'
import { readClipboardText } from '../clipboard'
import { noteMarkdown } from './markdown'
import { pastePlain, pasteUrlAsIn } from './noteKeys'
import { pasteTransaction, pasteUrlAs, plainPaste } from './paste'
import { chooserOf, pasteChooser, pickFormat } from './pasteChooser'

vi.mock('../clipboard', () => ({ readClipboardText: vi.fn<() => Promise<string>>() }))

const url = 'https://example.org'
const note = (doc = '') =>
  EditorState.create({
    doc,
    extensions: [
      noteMarkdown,
      history(),
      pasteChooser(null),
      ySyncFacet.of(new YSyncConfig(new Y.Doc().getText('body'), null)),
    ],
  })

function editor(state: EditorState) {
  const target = {
    state,
    dom: { isConnected: true },
    composing: false,
    compositionStarted: false,
    dispatch(spec: TransactionSpec) {
      target.state = target.state.update(spec).state
    },
  }
  return { target, view: target as unknown as EditorView }
}

const lock = (state: EditorState) =>
  state.update({ effects: StateEffect.appendConfig.of(EditorState.readOnly.of(true)) }).state

beforeEach(() => {
  vi.mocked(readClipboardText).mockReset().mockResolvedValue(url)
})

describe.each([
  { command: 'plain text', paste: pastePlain },
  { command: 'URL as', paste: pasteUrlAsIn },
])('pending paste of $command', ({ paste }) => {
  it('cannot paste in the next note, even if both are empty', async () => {
    const { view, target } = editor(note())
    const waiting = paste(view)
    target.state = note()
    await waiting
    expect(target.state.doc.toString()).toBe('')
    expect(chooserOf(target.state)).toBeNull()
  })

  it('drops a result that no longer belongs to this selection or document', async () => {
    for (const change of [{ selection: { anchor: 3 } }, { changes: { from: 2, insert: 'new' } }]) {
      const { view, target } = editor(note('body'))
      const waiting = paste(view)
      const changed = target.state.update(change).state
      target.state = changed
      await waiting
      expect(target.state).toBe(changed)
    }
  })

  it('leaves a locked or detached editor and a composition alone', async () => {
    for (const reason of ['locked', 'detached', 'composing']) {
      const { view, target } = editor(note('body'))
      const waiting = paste(view)
      if (reason === 'locked') target.state = lock(target.state)
      if (reason === 'detached') target.dom.isConnected = false
      if (reason === 'composing') target.compositionStarted = true
      await waiting
      expect({ reason, text: target.state.doc.toString() }).toEqual({ reason, text: 'body' })
    }
  })

  it('accepts harmless editor updates and undoes the paste independently', async () => {
    const { view, target } = editor(note('body'))
    const waiting = paste(view)
    target.state = target.state.update({}).state
    await waiting
    expect(target.state.doc.toString()).toBe(url + 'body')
    let result = target.state
    undo({ state: result, dispatch: (tr: Transaction) => (result = tr.state) })
    expect(result.doc.toString()).toBe('body')
  })
})

it('never reads clipboard contents for a locked note', async () => {
  const { view } = editor(lock(note()))
  await pastePlain(view)
  await pasteUrlAsIn(view)
  expect(readClipboardText).not.toHaveBeenCalled()
  expect(plainPaste(view.state, 'x')).toBeNull()
  expect(pasteTransaction(view.state, url, 'link')).toBeNull()
  expect(pasteUrlAs(view.state, url)).toBeNull()
})

it('dismisses a link chooser when the note becomes read-only', () => {
  let state = note()
  state = state.update(pasteUrlAs(state, url)!).state
  expect(chooserOf(state)).not.toBeNull()
  state = lock(state)
  expect(chooserOf(state)).toBeNull()
  pickFormat({ state, dispatch: (tr) => (state = tr.state) }, 'autolink')
  expect(state.doc.toString()).toBe(url)
})
