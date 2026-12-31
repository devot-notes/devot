// Runs only in Node, with unmodified CodeMirror/Devot modules and the host ICU.
// Exercise cumulative EditorState transactions independently of the NSH adapter.
import { EditorState } from '@codemirror/state'
import { noteMarkdown } from '../../src/renderer/src/editor/markdown.ts'
import { TABLE_COMMANDS } from '../../src/renderer/src/editor/tableCommands.ts'
import { lineFeeds } from '../../src/core/text.ts'

export const raw = [
  '| Item | Price |',
  '| :--- | ---: |',
  '| \u8336\ud83c\udf75 | 12 |',
  '| a\\|b | [[Another note]] |',
  '| cafe\u0301 | [link](devot://note/01940000-0000-7000-8000-000000000001) |',
  '',
  'After \ud83d\udc69\u200d\ud83d\udcbb **bold** and $x$.',
  '',
  '```md',
  '| A | B |',
  '|---|---|',
  '| 1 | 2 |',
  '```',
  '',
].join('\r\n')
export const control = lineFeeds(raw)
export function trace() {
  let state = EditorState.create({ doc: control, extensions: [noteMarkdown] })
  return [
    ['Next cell', 'nextCell'],
    ['Column left', 'moveColumnLeft'],
    ['Center', 'alignCenter'],
    ['Next cell', 'nextCell'],
    ['Previous cell', 'previousCell'],
    ['Next cell', 'nextCell'],
    ['Next cell', 'nextCell'],
    ['Row down', 'moveRowDown'],
    ['Right', 'alignRight'],
  ].map(([label, id]) => {
    const tx = TABLE_COMMANDS[id](state)
    if (!tx) throw Error('Control rejected ' + id)
    state = state.update(tx).state
    const head = state.selection.main.head
    const row = state.doc.lineAt(head)
    return { label, id, text: state.doc.toString(), line: row.number - 1, column: head - row.from }
  })
}
