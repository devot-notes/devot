import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { build } from 'esbuild'
const root = process.argv[2]
const {
  documentFor,
  readingPage,
  touchesPage,
  headingMatcher,
  outlineHeadings,
  matchingHeadings,
  currentHeading,
} = await import(pathToFileURL(join(root, 'document.js')).href)
const catalog = await import(pathToFileURL(join(root, 'catalog.ts')).href)
const splitter = join(root, 'splitter.mjs')
await build({
  entryPoints: [join(import.meta.dirname, '../../src/core/preview/blocks.ts')],
  format: 'esm',
  bundle: true,
  platform: 'node',
  outfile: splitter,
})
const { splitBlocks } = await import(pathToFileURL(splitter).href)
const sha = (text) => createHash('sha256').update(text).digest('hex')
for (const [index, note] of catalog.examples.entries()) {
  const source = note.read()
  const expected = [
    '0c44632b9f56d1ecfe263676bb81ce522dafabfb3c07102f4f376bed3991d9b4',
    '0723a09ef58a2bc50122286925fcce086d0484d5135a50b876a526b0c4c850d2',
    '19acb0fa3ae2cb89eac809e1511e489d2694f4cbc243a8f80f2ac49c3a410e4b',
    '34bc8e7d3ffc44d32e51cae1081312059cb5c6d043e02a79d3508db64f9140df',
  ][index]
  assert.equal(sha(source), expected)
  assert.equal(note.key, 'org.devot.notes.nshqa.batchqa.v15.' + expected)
  const synthetic = documentFor(note.key, source, null, note.client)
  const start = { line: 0, column: 0 }
  synthetic.change({ edits: [{ range: { start, end: start }, text: 'X' }], value: 'X' + source })
  const record = JSON.parse(synthetic.checkpoint())
  assert.equal(
    documentFor(note.key, source, JSON.stringify(record), note.client).value(),
    'X' + source,
  )
  writeFileSync(join(root, 'body-' + index + '.md'), source)
  writeFileSync(
    join(root, 'change-' + index + '.json'),
    JSON.stringify({ client: note.client, record }),
  )
  if (index >= 2) assert.ok(source === fixture(index === 2 ? 204800 : 5242880))
  const clean = documentFor(note.key, source, null, note.client)
  const headings = outlineHeadings(source)
  const match = headingMatcher(headings)
  for (const q of ['section', '11 section', '0', 'Section 1', 'Trial', 'missing', '']) {
    assert.deepEqual(match(q), matchingHeadings(headings, q))
  }
  assert.equal(new Set(headings.map((h) => h.key)).size, headings.length)
  if (index >= 2) {
    assert.equal(headings.length, index === 2 ? 565 : 14497)
    const lines = source.split('\n')
    let line = 1,
      lineOffset = 0
    for (const [i, h] of headings.entries()) {
      while (line < h.line) {
        lineOffset += lines[line - 1].length + 1
        line++
      }
      assert.equal(clean.offset({ line: h.line - 1, column: 0 }), lineOffset)
      assert.equal(currentHeading(headings, h.line), i)
      assert.equal(lines[h.line - 1].slice(h.level + 1), h.label)
    }
    console.log('Ordered heading offsets', note.title, headings.length)
  }
  const boundaries = new Set(splitBlocks(source, 4096).map((b) => b.offset))
  const pages = []
  for (let at = 0; at !== null;) {
    assert.ok(boundaries.has(at), 'cut diverges from whole-document splitter')
    const part = readingPage(source, at)
    assert.ok(!part.blocked && part.text.length > 0 && part.text.length <= 12288)
    if (part.next !== null) assert.equal(part.next, at + part.text.length)
    pages.push(part.text)
    at = part.next
  }
  assert.equal(sha(pages.join('')), expected)
  if (index === 2) writeFileSync(join(root, 'page.md'), pages[0])
  console.log(note.title, Buffer.byteLength(source), pages.length, 'pages', sha(source))
}
for (const s of ['```md\n', '$$\n', '<!--\n']) {
  const long = s + 'a\n\n## Not a break\n'.repeat(1500)
  assert.ok(readingPage(long, 0).blocked)
}
const note = catalog.examples[0]
const source = readFileSync(join(root, 'original.md'), 'utf8')
assert.ok(source === note.read())
const doc = documentFor(note.key, source, null, note.client)
const point = (column) => ({ line: 0, column })
const op = (from, to, text) => ({ range: { start: point(from), end: point(to) }, text })
const edits = [op(2, 4, 'XY')]
const valid = source.slice(0, 2) + 'XY' + source.slice(4)
for (const value of [
  '!' + valid.slice(1),
  valid.slice(0, -1) + '!',
  valid.slice(0, 2) + '!!' + valid.slice(4),
  valid + 'x',
]) {
  assert.throws(() => doc.change({ edits, value }), /Source mismatch/)
  assert.equal(doc.value(), source)
}
doc.change({ edits, value: valid })
const grouped = '@' + valid.slice(1, 4) + '!' + valid.slice(5)
assert.throws(
  () => doc.change({ edits: [op(4, 5, '!'), op(0, 1, '@')], value: grouped + '?' }),
  /Source mismatch/,
)
doc.change({ edits: [op(4, 5, '!'), op(0, 1, '@')], value: grouped })
assert.equal(doc.value(), grouped)
assert.equal(documentFor(note.key, source, doc.checkpoint(), note.client).value(), grouped)
console.log('Exact single and multiple edit validation, rejection and recovery passed')

for (const repeat of [true, false]) {
  const outlineSample = Array.from(
    { length: 120 },
    (_, i) =>
      '## ' +
      ['caf\u00e9', 'cafe\u0301', '\uff21', '\u4e2d\u6587', 'link', '\ud83d\ude80'][i % 6] +
      ' ' +
      (repeat ? i % 2 : i),
  ).join('\n')
  const headings = outlineHeadings(outlineSample)
  const match = headingMatcher(headings)
  for (const q of ['Cafe', 'a', '\uff21', '1 link', '\u4e2d', '\ud83d\ude80', '0', 'missing', '']) {
    assert.deepEqual(match(q), matchingHeadings(headings, q))
  }
}
console.log('Outline matcher agrees with shipped matching for repeated and distinct Unicode labels')

for (const start of [0, 4380]) {
  const end = start + 12288
  assert.equal(touchesPage(start, end), true)
  assert.equal(touchesPage(start, end + 1), false)
  const before = 'abc\n\n'.repeat(5000)
  for (const pos of [end + 1, end + 20, before.length]) {
    assert.deepEqual(
      readingPage(before, start),
      readingPage(before.slice(0, pos) + 'x' + before.slice(pos), start),
    )
  }
}
const multi = documentFor(note.key, source, null, note.client)
assert.equal(
  multi.change({
    edits: [op(5, 5, 'x'), op(1, 1, 'y')],
    value: source.slice(0, 1) + 'y' + source.slice(1, 5) + 'x' + source.slice(5),
  }),
  1,
)

import { headingInput } from './heading-input.mjs'
const baselineFile = join(root, 'original-headings.mjs')
await build({
  entryPoints: [join(import.meta.dirname, '../../src/renderer/src/outline/headings.ts')],
  format: 'esm',
  platform: 'node',
  bundle: true,
  outfile: baselineFile,
})
const { outlineHeadings: referenceHeadings } = await import(pathToFileURL(baselineFile).href)
for (const n of [204800, 5242880]) {
  const markdown = fixture(n)
  const input = headingInput(markdown)
  assert.deepEqual(outlineHeadings(markdown), referenceHeadings(markdown))
  console.log('Source units, parser units', markdown.length, input.text.length)
  assert.ok(
    input.text.length < markdown.length / 2,
    'Unrelated paragraphs still reach the heading parser',
  )
}
const pad = 'An ordinary paragraph in this fixture.\n'.repeat(2048)
const difficult = [
  '# A\n###### deep\n# A\n## nested ###\n# A',
  '# a\n~~~js\n## fake\n~~~~ \n  ## b\n    # indented\n',
  '\x60\x60\x60\x60\n# a\n\x60\x60\x60\n# b\n\x60\x60\x60\x60\n# ok',
  '###\tLune \ud83d\ude80\n## Cafe\u0301\n\t# deep\n#\t a ### ',
  '---\n# hidden\n...\n# visible',
  '\uFEFF---\u00a0\n# hidden\n...\n# visible',
  '### hi\r\ntext\r\n===\r\n',
  '# A\n- x\n  ===\n  ## B',
  '> one\n> --- \t\n## Next',
  'a\n===\n# ok\n\n| A |\n| --- |\n',
  '$$\n# math\n$$\n<!--\n# HTML\n-->\n',
  '### end\nfour\u2028# five\n\n#### header\nlast',
  '# a\n' + ' '.repeat(20000) + '# indented\n# b',
  '  ## end no newline',
]
for (const sequence of difficult) {
  for (const text of [sequence + '\n' + pad, pad + sequence, pad + sequence + '\n' + pad]) {
    assert.deepEqual(outlineHeadings(text), referenceHeadings(text))
  }
}
let state = 12345
const next = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0)
for (let trial = 0; trial < 24; trial++) {
  const lines = [
    '# top',
    '    ## skip',
    '  # repeat',
    '## repeat',
    '### ok',
    '~',
    '~~~test',
    '~~~~',
    '\x60\x60\x60',
    ' \x60\x60\x60',
    '###\t',
    '    ~~~',
    '\t# none',
    'plain',
    '',
  ]
  if (trial % 2) lines.push('---\t', '===', '> - a', 'ref\n---')
  const text = pad + Array.from({ length: 400 }, () => lines[next() % lines.length]).join('\n')
  assert.deepEqual(outlineHeadings(text), referenceHeadings(text))
}
console.log('Exact equality to shipped outline for 42 edge cases and 24 deterministic mixtures')
