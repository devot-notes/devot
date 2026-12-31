// The production kit and a separate call-count build run on identical input.
// Only the latter counts Text.of calls in this adapter, without patching shared modules.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'

const kit = process.argv[2]
const { examples } = await import(pathToFileURL(join(kit, 'catalog.ts')).href)
const file = join(import.meta.dirname, 'document.mjs')
const raw = readFileSync(file, 'utf8')
assert.ok(raw.includes('Text.of('))
const outfile = join(kit, 'counted.mjs')
const counting = process.argv[3] === '--count'
if (counting)
  await build({
    stdin: {
      contents:
        raw.replaceAll('Text.of(', 'tracked(') +
        '\nexport const counts = []\nfunction tracked(lines){counts.push(lines.length);return Text.of(lines)}',
      resolveDir: import.meta.dirname,
    },
    define: {
      __WEEKLY_BYTES__: JSON.stringify([...readFileSync(join(kit, 'Weekly.png'))]),
      __SYNTHETIC_CLIENT__: '0',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
  })
const code = await import(pathToFileURL(counting ? outfile : join(kit, 'document.js')).href)
const actual = code
const p = (line, column = 0) => ({ line, column })
const edit = (start, end, text) => ({ range: { start, end }, text })
for (const note of examples.slice(2)) {
  const source = note.read()
  const edits = [7, 6, 4, 2, 0].map((line) => edit(p(line), p(line), '  '))
  const lines = source.split('\n')
  for (const e of edits) lines[e.range.start.line] = '  ' + lines[e.range.start.line]
  const value = lines.join('\n')
  const doc = code.documentFor(note.key, source, null, note.client)
  if (counting) code.counts.length = 0
  assert.equal(doc.change({ edits, value }), 0)
  const sizes = code.counts?.slice()
  assert.equal(doc.value(), value)
  const restored = code.documentFor(note.key, source, doc.checkpoint(), note.client)
  assert.equal(restored.value(), value)
  assert.equal(restored.currentText(), value)
  assert.equal(restored.offset(p(6)), lines.slice(0, 6).join('\n').length + 1)
  const undo = edits.map(({ range: { start } }) => edit(start, p(start.line, 2), ''))
  doc.change({ edits: undo, value: source })
  assert.equal(doc.value(), source)
  assert.equal(doc.currentText(), source)
  if (counting) {
    console.log(note.title, 'Text.of line counts for 5-edit indent', sizes)
    if (source.length > 262144) assert.deepEqual(sizes, [], 'Rebuilt a large document tree')
    else assert.ok(sizes.length > 0, 'Missing small-document control')
  }
}

if (counting) process.exit(0)
execFileSync(process.execPath, [import.meta.filename, kit, '--count'], { stdio: 'inherit' })
// Distant replacements (including a multiline range), line insertion, Unicode
// and removal. The independent oracle uses the original line offsets.
const note = examples[3]
const source = note.read()
const rows = source.split('\n')
const last = rows.length - 3
const index = (line) => rows.slice(0, line).join('\n').length + 1
const changes = [
  edit(p(last), p(last + 1), ''),
  edit(p(511), p(512), 'mid\n\u4e2d\ud83d\ude80\n'),
  edit(p(4, 1), p(4, 4), 'XXX'),
]
const prefix = index(4) + 1
const middle = index(511)
const value =
  source.slice(0, prefix) +
  'XXX' +
  source.slice(prefix + 3, middle) +
  changes[1].text +
  source.slice(index(512), index(last)) +
  source.slice(index(last + 1))
const doc = actual.documentFor(note.key, source, null, note.client)
const original = doc.checkpoint()
for (const i of [
  0,
  prefix - 1,
  prefix,
  prefix + 3,
  16384,
  65536,
  middle,
  middle + 3,
  value.length - 1,
]) {
  const damaged = value.slice(0, i) + (value[i] === 'z' ? 'y' : 'z') + value.slice(i + 1)
  assert.throws(() => doc.change({ edits: changes, value: damaged }), /Source mismatch/)
  assert.equal(doc.value(), source)
  assert.equal(doc.checkpoint(), original)
}
for (const bad of [value.slice(1), value + '\n']) {
  assert.throws(() => doc.change({ edits: changes, value: bad }), /Source mismatch/)
}
for (const edits of [
  changes.toReversed(),
  [changes[0], changes[0]],
  [changes[0], edit(p(4), p(5), '\r')],
]) {
  assert.throws(() => doc.change({ edits, value }), /Ambiguous edit/)
}
assert.equal(doc.checkpoint(), original)
doc.change({ edits: changes, value })
assert.equal(doc.value(), value)
assert.equal(actual.documentFor(note.key, source, doc.checkpoint(), note.client).value(), value)
const updated = value.split('\n')
for (const n of [4, 255, 256, 510, 512, 514, last - 1])
  assert.equal(doc.offset(p(n)), updated.slice(0, n).join('\n').length + 1)
const short = 'x\n\ud83d\ude80\n' + 'q'.repeat(262144)
const crossing = actual.documentFor('synthetic.short', short, null, note.client)
const result = 'xx\n\ud83d\ude80\n' + 'q'.repeat(262137)
crossing.change({ edits: [edit(p(2), p(2, 7), ''), edit(p(0), p(0), 'x')], value: result })
assert.equal(crossing.value(), result)
assert.equal(crossing.offset(p(2, 10)), 16)
assert.throws(() => crossing.offset(p(1, 1)), /Invalid column/)
console.log(
  'Unchanged and replaced spans, rejection before mutation, sparse boundaries and return below cap passed',
)

// Fixed-seed differential changes on a long single row. Include a surrogate
// pair across the first 16 KiB comparison boundary and edits at both edges.
let seed = 1515
function next(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed % n
}
const wide = 'a'.repeat(16383) + '\ud83d\ude80' + 'b'.repeat(254000)
const pieces = ['', 'x', '\n', '\u4e2d\ud83d\ude80', 'e\u0301']
for (let i = 0; i < 48; i++) {
  const d = actual.documentFor('synthetic.batch', wide, null, note.client)
  const batch = []
  let expected = wide
  const n = 2 + next(7)
  for (let j = n - 1; j >= 0; j--) {
    const column = j === n - 1 && i % 2 === 0 ? wide.length : 17000 + j * 30000 + next(29980)
    const end = Math.min(wide.length, column + next(8))
    const text = pieces[next(pieces.length)]
    batch.push(edit(p(0, column), p(0, end), text))
    expected = expected.slice(0, column) + text + expected.slice(end)
  }
  if (i % 3 === 0) {
    batch.push(edit(p(0), p(0, 1), '#'))
    expected = '#' + expected.slice(1)
  }
  const bad = expected.slice(0, 16384) + '!' + expected.slice(16385)
  assert.throws(() => d.change({ edits: batch, value: bad }), /Source mismatch/)
  assert.equal(d.currentText(), wide)
  d.change({ edits: batch, value: expected })
  assert.equal(d.currentText(), expected)
  assert.equal(d.value(), expected)
  assert.equal(
    actual.documentFor('synthetic.batch', wide, d.checkpoint(), note.client).value(),
    expected,
  )
}
console.log('48 deterministic multi-edit comparisons, rejection and replay passed')
