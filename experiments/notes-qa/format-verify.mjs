import { commandStart } from './command-window.mjs'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Build the original commands separately. Compare all bytes AND both ends
// of each directed selection, including refusals and a replay after Undo.
const root = process.argv[2]
const outfile = join(root, 'format-reference.mjs')
await build({
  stdin: {
    contents: [
      "export {EditorState} from '@codemirror/state'",
      "export {noteMarkdown} from '../../src/renderer/src/editor/markdown.ts'",
      "export {context} from '../../src/renderer/src/editor/formatContext.ts'",
      "export {FORMAT_COMMANDS} from '../../src/renderer/src/editor/formats.ts'",
      "export {toggleTaskAtCaret} from '../../src/renderer/src/editor/lineCommands.ts'",
      "export {COMMANDS} from '../../src/renderer/src/commands/registry.ts'",
    ].join('\n'),
    resolveDir: import.meta.dirname,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
})
const { EditorState, noteMarkdown, context, FORMAT_COMMANDS, toggleTaskAtCaret, COMMANDS } =
  await import(pathToFileURL(outfile).href)
const { documentFor, formats } = await import(pathToFileURL(join(root, 'document.js')).href)
assert.equal(new Set(formats.map((f) => f.id)).size, 16)
for (const { id, key } of formats) {
  const registered = COMMANDS.find(
    (c) => c.id === (id === 'toggleTask' ? 'edit.toggleTask' : 'format.' + id),
  )
  assert.ok(registered, id)
  assert.equal(key, (registered.keys[0] ?? '').toLowerCase(), id)
}
function point(doc, pos) {
  const row = doc.lineAt(pos)
  return { line: row.number - 1, column: pos - row.from }
}
const digest = createHash('sha256')
let accept = 0,
  refuse = 0
function check(id, text, anchor, head) {
  const state = EditorState.create({
    doc: text,
    selection: { anchor, head },
    extensions: [noteMarkdown],
  })
  assert.ok(context(state))
  const doc = documentFor('qa:selection', text)
  const selection = [{ anchor: point(state.doc, anchor), head: point(state.doc, head) }]
  const result = doc.format(selection, id)
  let spec
  if (id === 'toggleTask')
    toggleTaskAtCaret({
      state: state.update({}).state,
      dispatch: (s) => {
        spec = s
      },
    })
  else spec = FORMAT_COMMANDS[id](state)
  const tx = spec && state.update(spec)
  digest.update(JSON.stringify([id, text, anchor, head, result]))
  if (!tx?.docChanged) {
    assert.equal(result, null, id)
    refuse++
    return
  }
  const expected = tx.newDoc.toString()
  const target = tx.newSelection.main
  assert.equal(result?.expected, expected, id)
  assert.deepEqual(
    result.selection,
    { anchor: point(tx.newDoc, target.anchor), head: point(tx.newDoc, target.head) },
    id,
  )
  const edits = result.edits.slice().reverse()
  let actual = text
  for (const { range, text: insert } of edits)
    actual = actual.slice(0, doc.offset(range.start)) + insert + actual.slice(doc.offset(range.end))
  assert.equal(actual, expected, id)
  doc.change({ edits, value: actual })
  assert.equal(doc.value(), expected, id)
  const saved = doc.checkpoint()
  assert.equal(documentFor('qa:selection', text, saved).value(), expected, id)
  doc.change({
    edits: [
      { range: { start: { line: 0, column: 0 }, end: point(tx.newDoc, expected.length) }, text },
    ],
    value: text,
  })
  assert.equal(doc.value(), text)
  assert.deepEqual(doc.format(selection, id), result)
  accept++
}
const examples = [
  ['', 0, 0],
  ['abc', 2, 2],
  ['one\ntwo', 0, 7],
  ['one\ntwo', 7, 0],
  ['one\ntwo', 0, 4],
  ['**one**', 2, 5],
  ['**one**', 3, 4],
  ['a`b', 0, 3],
  ['\u4e2d\u6587 \ud83d\ude80 cafe\u0301', 11, 0],
  ['- [ ] a\n- [x] b\n- [ ] c', 0, 23],
  ['- a\n  - b', 4, 9],
  ['---\na: b\n---\nText', 4, 7],
  ['```js\nhello\n```', 6, 11],
  ['[link](https://example.invalid) and [[Wiki]]', 1, 5],
  ['> - [ ] read', 12, 12],
]
for (const { id } of formats) for (const example of examples) check(id, ...example)
const deep = 'part\n\n'.repeat(1500) + '- [ ] distant'
check('toggleTask', deep, deep.length, deep.length)
const single = documentFor('q', '\ud83d\ude80')
const where = (column) => [{ anchor: { line: 0, column }, head: { line: 0, column } }]
assert.equal(single.format([...where(0), ...where(2)], 'bold'), null)
assert.equal(single.format(where(0), 'constructor'), null)
assert.throws(() => single.format(where(1), 'bold'), /Invalid column/)
assert.equal(single.value(), '\ud83d\ude80')
// A command must not move the document out of the supported command
// range. An exactly-at-limit result is still valid.
for (const delta of [0, 4]) {
  const body = 'abc\n\n' + 'x'.repeat(256 * 1024 - 5 - delta)
  const bounded = documentFor('bounded', body)
  const result = bounded.format(where(0), 'bold')
  if (delta === 0)
    assert.equal(
      result?.overflow,
      true,
      'oversize result was accepted: ' + result?.expected?.length,
    )
  else assert.equal(result?.expected, '****' + body)
  assert.equal(bounded.value(), body)
}
// Exact equality matters. Same length, different text at the same offsets
// must not reuse an old parse tree across a user edit.
const first = 'abc\nabc\nabc',
  fenced = '```\nabc\n```'
const doc = documentFor('switch', first)
const selection = [{ anchor: { line: 1, column: 0 }, head: { line: 1, column: 3 } }]
const step = doc.prepareFormat(selection)
assert.ok(step())
assert.ok(doc.format(selection, 'bold')?.expected)
doc.change({
  edits: [{ range: { start: { line: 0, column: 0 }, end: { line: 2, column: 3 } }, text: fenced }],
  value: fenced,
})
assert.equal(doc.format(selection, 'bold'), null)
assert.equal(doc.value(), fenced)
// Keep the short-suite digest directly comparable to v9. The independent
// full-document reference above never calls commandStart.
const originalDigest = digest.copy().digest('hex')
assert.equal(originalDigest, 'ec57f4b8c55a45114befa5e11e93a13aabf208868337d8698097aee16055d135')
const guard = 'Paragraph before the range.\n\n'
const pad = ('word '.repeat(40) + '\n\n').repeat(330)
const closed = '\n\n```ts\nconst x = 3\n```\n\n'
const prefix = pad + closed + guard
const longCases = [
  ...examples,
  ['## A\n\n**one**\n\n- [x] two\n  - nested\n\n> done', 2, 41],
  ['1. one\n2. two\n   1. child\n3. three', 8, 12],
  ['Setext\n======\nBody\n', 0, 9],
  ['A $x^2$ and **weight**\nnext', 25, 3],
  ['> quote\nlazy continuation', 9, 17],
  ['|A|B|\n|---|---|\n|a\\|b|[[wiki]]|', 17, 28],
  ['<div>\n\ntext\n</div>', 6, 10],
  ['\u4e2d\ud83d\ude80\n\n\u91cd\u590d', 7, 0],
  ['- [ ] first\n- [x] second\n\n', 24, 0],
  ['Code\n\n```md\n## nested\n\n*inside*', 20, 26],
]
for (const [body, anchor, head] of longCases) {
  const text = prefix + body
  const a = prefix.length + anchor,
    b = prefix.length + head
  assert.ok(commandStart(text, Math.min(a, b)) > 0)
  for (const { id } of formats) check(id, text, a, b)
}
const rejected = [
  '---\n' + pad,
  pad + '<!--\n\n',
  pad + '<script>\n\n',
  pad + '~~~md\n\n',
  pad + '```md\n\n',
  pad + '    ```\n\n',
  pad + '> ```\n\n',
  pad + '- ```\n\n',
  pad + '````\n\n',
  pad + '```\ncode\n  ```\n\n',
  pad + 'unsafe ```\n\n',
  pad + '\r\n',
  pad + 'a'.repeat(17000) + '\n',
]
for (const source of rejected) {
  const text = source + guard + 'target'
  assert.equal(commandStart(text, text.length), 0)
  if (text.includes('\r'))
    assert.throws(() => documentFor('invalid-seed', text), /Invalid synthetic seed/)
  else check('bold', text, text.length - 6, text.length)
}
// Mutate an earlier opening fence without changing any downstream
// offsets. Selection state must never authorize an edit in code.
const open = pad + '```\n\n' + guard + 'target'
const plain = open.replace('```', 'abc')
const stale = documentFor('stale', plain)
const row = plain.split('\n').length - 1
const pos = [{ anchor: { line: row, column: 0 }, head: { line: row, column: 6 } }]
assert.equal(stale.format(pos, 'bold').expected, plain.slice(0, -6) + '**target**')
const line = pad.split('\n').length - 1
stale.change({
  edits: [{ range: { start: { line, column: 0 }, end: { line, column: 3 } }, text: '```' }],
  value: open,
})
assert.equal(stale.format(pos, 'bold'), null)
assert.equal(stale.value(), open)
const { examples: notes } = await import(pathToFileURL(join(root, 'catalog.ts')).href)
const actual = notes[2].read()
const cut = commandStart(actual, actual.length)
assert.ok(cut > 0 && actual.length - cut < 16384)
for (const { id } of formats) check(id, actual, actual.length, actual.length)
for (const id of ['bold', 'italic', 'code', 'strikethrough']) {
  check(id, actual, actual.length - 4, actual.length)
  check(id, actual, actual.length, actual.length - 27)
}
const before = actual.lastIndexOf('**bold**')
check('bold', actual, before + 2, before + 6)
assert.equal(commandStart(actual, 0), 0)

console.log(
  JSON.stringify({
    commands: formats.length,
    accept,
    refuse,
    originalDigest,
    total: accept + refuse,
    units: actual.length,
    cut,
    remaining: actual.length - cut,
    transactionsSha256: digest.digest('hex'),
  }),
)
