// Independent oracle. No preview renderer or Compose-to-Markdown conversion.
import { build } from 'esbuild'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const kit = process.argv[2]
const outfile = join(kit, 'write-reference.mjs')
await build({
  stdin: {
    contents: [
      "export {EditorState} from '@codemirror/state'",
      "export {noteMarkdown} from '../../src/renderer/src/editor/markdown.ts'",
      "export {writeRanges} from '../../src/renderer/src/editor/write/rules.ts'",
    ].join('\n'),
    resolveDir: import.meta.dirname,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile,
})
const { EditorState, noteMarkdown, writeRanges } = await import(pathToFileURL(outfile).href)
const { projectHints, hintLimit } = await import(pathToFileURL(join(kit, 'document.js')).href)
const writeHints = (text) => projectHints(text)?.labels ?? null
const fixtures = [
  '**bold**\nend',
  '# Plan\nSome **bold**, *slanted* and `code` with [a link](https://example.com).',
  '## \u8ba1\u5212\n\n\ud83d\ude80 **cafe\u0301** __one__ _two_ [x](http://example.com)\n\n**last**',
  '###### Test\n\n**a** *b* `[a](x)`',
  'abc\n\n# Heading\n\nfirst **line**\nsecond *line*\n\n\ud83d\ude80 **\u4e2d\u6587**',
]
let assertions = 0
for (const text of fixtures) {
  const state = EditorState.create({ doc: text, extensions: [noteMarkdown] })
  const tree = noteMarkdown.language.parser.parse(text)
  const offset = (p) => state.doc.line(p.line + 1).from + p.column
  const replacements = writeHints(text).map((d) => ({
    from: offset(d.range.start),
    to: offset(d.range.end),
    label: d.label,
  }))
  assert.ok(replacements.length > 0)
  for (let a = -1; a <= text.length; a++)
    for (const b of new Set([a, a === -1 ? a : Math.min(text.length, a + 7)])) {
      const hide = writeRanges(state, tree, a < 0 ? [] : [{ from: a, to: b }]).filter(
        (r) => r.kind === 'hide',
      )
      let expected = text,
        view = text
      for (const r of hide.sort((x, y) => y.from - x.from))
        expected = expected.slice(0, r.from) + expected.slice(r.to)
      for (const r of replacements.slice().reverse())
        if (a > r.to || b < r.from) view = view.slice(0, r.from) + r.label + view.slice(r.to)
      assert.equal(view, expected, JSON.stringify({ text, a, b, view, expected }))
      assertions++
    }
}
for (const text of [
  '---\n**yaml**\n---\n',
  '~~~js\n**code**\n~~~',
  '    **indented**\n',
  '| **a** | b |\n|---|---|\n|c|d|',
  '[[**Wiki**]]',
  '[**note**](devot://note/42)',
  '![x](https://example.com)',
  '**nested *italic* ok**',
  '**two\nlines**',
  '> **quote**',
  '- **item**',
  '## *nested*',
  '<b>**markup**</b>',
  '\\*\\*stars\\*\\*',
  '**' + 'x'.repeat(161) + '**',
  '[a **bold** b](https://example.org)',
  '[local](file:///tmp/x)',
  '[link](javascript:alert(1))',
  '$**math**$',
])
  assert.deepEqual(writeHints(text), [], text)
assert.equal(writeHints('a\r\nb'), null)
assert.equal(writeHints('a'.repeat(hintLimit + 1)), null)
assert.deepEqual(writeHints('a'.repeat(hintLimit)), [])
assert.equal(writeHints('**x** '.repeat(81)), null)
assert.equal(writeHints('**x** '.repeat(80)).length, 80)
console.log(
  'Compared',
  assertions,
  'original Write projections across',
  fixtures.length,
  'documents plus unsupported and limit guards',
)

// The earliest verified delta governs reuse. Use a fresh parse as the oracle,
// also when old and new drafts have the same length or differ by a single mark.
let hits = 0,
  checks = 0
for (const start of [
  '# Plan\n\nSome **bold**\n\nlast sentence.',
  '**x**\n\n\u4e2d\u6587\nnext',
  '## A\n\n[[test]]\n\nordinary',
  '~~~\n\nordinary',
  '[id]: https://example.invalid\n\nordinary',
  '---\ntitle: a\n---\n\nordinary',
  'a\n\n**b**\n\nordinary',
  'plain',
  '# First\n\n**early**\n\nlast\n**ab**',
  'first\n\n**alpha** _beta_',
  '---\na: b\n---\n\n**one**\nlast *end*',
  '## Title\n\n**nested *inner* tail**',
  'a\n\nplain\n\ntext **last**',
]) {
  const state = projectHints(start)
  for (let pos = 0; pos <= start.length; pos++)
    for (const add of [
      'z',
      '\u8ba1',
      '\ud83d\ude80',
      '\n',
      '\n\n',
      '[x](https://example.com)',
      '**m**',
      '*',
      '\n# new',
      '~~',
      '---',
      '_',
      '\u0301',
      '',
    ]) {
      const next = start.slice(0, pos) + add + start.slice(pos + (add === '' ? 1 : 0))
      const actual = projectHints(next, state, pos, start)
      assert.deepEqual(actual, projectHints(next), JSON.stringify({ start, pos, add }))
      checks++
      if (actual === state) hits++
    }
}
assert.ok(hits > 0 && hits < checks)
console.log(
  'Verified',
  checks,
  'incremental replacements vs full parse, including',
  hits,
  'safe reuses',
)

// The reference always recomputes from scratch. A simple interior word edit
// may replace one label but must leave the prefix and trailing labels intact.
const alpha = '# First\n\n**ab**\n\nlast *row*'
const projected = projectHints(alpha)
const change = alpha.indexOf('ab') + 1
const beta = alpha.slice(0, change) + 'x' + alpha.slice(change)
const edited = projectHints(beta, projected, change, alpha)
assert.deepEqual(edited, projectHints(beta))
assert.ok(
  edited.labels[0] === projected.labels[0] && edited.labels[2] === projected.labels[2],
  'An interior edit should not rebuild unrelated labels',
)
assert.equal(projected.labels[1].label, 'ab')
assert.deepEqual(projectHints(beta + 'z', edited, beta.length, beta), projectHints(beta + 'z'))
let wordChecks = 0
for (const active of [
  '**ab**',
  '_ab_',
  '**\u4e2d\ud83d\ude80ab**',
  '__ab__',
  '`ab`',
  '[ab](https://example.invalid)',
  '## ab',
  '\u4e2d **ab** and *x*',
  '**ab** again',
  '_ab_ *cd*',
  '**abc**',
  '**a' + 'b'.repeat(155) + '**',
  '[ab](devot://note/42)',
  '[[ab]]',
  '**a\u0301b**',
  '~~~\nab\n~~~',
  '**a**\n**ab**\n**b**',
  '**ab**\n\ntext',
  '[ab]: local',
  '## ab ###',
  '**ab**\n> quote',
  '* **ab**',
  '**abc**\n---',
]) {
  const old = '# First\n\n' + active + '\n\n**last**'
  const initial = projectHints(old)
  for (let pos = 9; pos < old.length; pos++) {
    for (const [drop, token] of [
      [0, 'x'],
      [0, '\u4e2d'],
      [0, '\ud83d\ude80'],
      [0, '***'],
      [0, '\n'],
      [1, ''],
      [1, 'y'],
      [2, 'ab'],
      [0, '9'],
    ]) {
      if (/[\uDC00-\uDFFF]/.test(old[pos]) || /[\uDC00-\uDFFF]/.test(old[pos + drop])) continue
      const next = old.slice(0, pos) + token + old.slice(pos + drop)
      const result = projectHints(next, initial, pos, old)
      assert.deepEqual(result, projectHints(next), JSON.stringify({ active, pos, drop, token }))
      assert.deepEqual(projectHints(old, result, pos, next), initial)
      wordChecks++
    }
  }
}
console.log('Single-edit and reverse oracle pairs', wordChecks)
