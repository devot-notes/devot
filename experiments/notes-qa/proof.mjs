// Exercise only a fresh generated "find" kit. Never open an installed profile.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { raw } from './find-cases.mjs'
const kit = process.argv[2]
const dir = mkdtempSync(join(tmpdir(), 'devot-shelf-'))
const input = readFileSync(join(kit, 'import-crlf.md'))
const original = readFileSync(join(kit, 'original.md'))
assert.deepEqual(input, Buffer.from(raw))
assert.deepEqual(original, Buffer.from(raw.replaceAll('\r\n', '\n')))
for (const file of [
  'Weekly.png',
  'App.tsx',
  'Library.tsx',
  'Reading.tsx',
  'Outline.tsx',
  'FormatPalette.tsx',
  'shelf.ts',
  'chrome.ts',
  'document.js',
  'fixture.ts',
  'catalog.ts',
  'Lifecycle.test.tsx',
  'Attachment.test.tsx',
  'nsh.json',
  'tsconfig.json',
]) {
  copyFileSync(join(kit, file), join(dir, file))
}
const run = (suite) => {
  const result = spawnSync('nsh', ['test', suite], { cwd: dir, encoding: 'utf8' })
  assert.equal(result.status, 0, suite + ' failed')
  return result.stdout + '\n' + result.stderr
}
const records = [
  ...run('Lifecycle.test.tsx').split('\n'),
  ...run('Attachment.test.tsx').split('\n'),
]
function read(prefix) {
  const lines = records.filter((s) => s.startsWith(prefix + ' '))
  assert.equal(lines.length, 1)
  return JSON.parse(lines[0].slice(prefix.length + 1))
}
const evidence = []
for (const [tag, file, expected] of [
  ['QA_CRLF', 'trial.md', input],
  ['QA_LF', 'edited.md', Buffer.concat([Buffer.from('Luna '), original])],
]) {
  const bytes = Buffer.from(read(tag))
  assert.deepEqual(bytes, expected)
  writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
  assert.deepEqual(readFileSync(join(dir, file)), expected)
  evidence.push({
    file,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })
}
const storage = read('QA_RECOVERY')
const prefix = 'org.devot.notes.nshqa.batchqa.v15.'
// Another CLI process receives only a snapshot from a successful app run.
// This does not mount a real user's profile or stand in for disk relaunch.
const snapshot = read('QA_PNG')
const chartKey = prefix + createHash('sha256').update(original).digest('hex')
const exportKey = prefix + 'outbox.Weekly.png'
assert.deepEqual(Object.keys(snapshot).sort(), [chartKey, exportKey])
const chartData = Buffer.from(JSON.parse(snapshot[exportKey]))
assert.deepEqual(chartData, readFileSync(join(kit, 'Weekly.png')))
writeFileSync(join(dir, 'Weekly-export.png'), chartData, { flag: 'wx', mode: 0o600 })
evidence.push({
  file: 'Weekly-export.png',
  bytes: chartData.length,
  sha256: createHash('sha256').update(chartData).digest('hex'),
})
const chartSuite = [
  "import {open,test} from 'nsh/test'",
  "import {original} from './fixture'",
  "test('Fresh host reads the attachment and reexports identical bytes',async()=>{",
  'const storage=' + JSON.stringify(snapshot),
  "const app=await open('./App.tsx',{platform:'macos',width:1320,height:820,storage})",
  "await app.waitFor('Reopened')",
  "if(app.value('id:source')!=='![Weekly](devot://file/01940000-0000-7000-8000-000000000011)\\n'+original) throw Error('Reopen mismatch')",
  "await app.press('Preview')",
  "await app.press('Export PNG')",
  "await app.waitFor('PNG in QA outbox')",
  "if(Object.entries(storage).some(([k,v])=>app.storage()[k]!==v))throw Error('Changed data')",
  '})',
].join('\n')
writeFileSync(join(dir, 'ChartRecovery.test.tsx'), chartSuite, { flag: 'wx', mode: 0o600 })
run('ChartRecovery.test.tsx')
const key = prefix + 'created.1'
const shelf = prefix + 'shelf'
assert.deepEqual(Object.keys(storage).sort(), [key, shelf])
const update = JSON.parse(storage[key])
assert.equal(update.key, key)
assert.equal(update.version, 1)
const peer = new Y.Doc()
Y.applyUpdate(peer, Uint8Array.from(update.update))
assert.equal(peer.share.size, 1)
const field = 'body'
const body = 'Atlas \u4e2d\ud83d\ude80'
assert.equal(peer.getText(field).toString(), body)
const catalog = JSON.parse(storage[shelf])
assert.equal(catalog.notes.length, 1)
assert.equal(catalog.notes[0].title, 'Orbit')
assert.equal(catalog.notes[0].pinned, true)
assert.ok(catalog.notes[0].deletedAt > 0)
assert.equal(catalog.books[1].name, 'Launch')
// A fresh CLI host rehydrates the fixture snapshot. This does not exercise
// native Storage file I/O or real app relaunch.
const suite = [
  "import {open,test} from 'nsh/test'",
  "test('Independent process with captured QA storage',async()=>{",
  'const storage=' + JSON.stringify(storage),
  "const app=await open('./App.tsx',{platform:'macos',width:1320,height:820,storage})",
  "await app.waitFor('Ready')",
  "await app.press('Library')",
  "await app.waitFor('1,000 notes')",
  "await app.press('Trash')",
  "await app.press('id:row--1')",
  "await app.press('Restore note')",
  "await app.waitFor('Note restored')",
  "await app.press('Pinned')",
  "await app.type('id:library-search','lunar')",
  "await app.waitFor('1 note')",
  "await app.press('id:row--1')",
  "await app.waitFor('Reopened')",
  "if(app.value('id:source')!==" +
    JSON.stringify(body) +
    "||app.texts('id:active-title').join('')!=='Orbit')throw Error('Bad restore')",
  'if(app.storage()[' +
    JSON.stringify(key) +
    ']!==storage[' +
    JSON.stringify(key) +
    "])throw Error('Modified checkpoint')",
  '})',
].join('\n')
writeFileSync(join(dir, 'Recovery.test.tsx'), suite, { flag: 'wx' })
run('Recovery.test.tsx')
writeFileSync(join(dir, 'recovery.json'), JSON.stringify({ catalog, update: update.update }), {
  flag: 'wx',
  mode: 0o600,
})
console.log(
  JSON.stringify(
    { evidence, independentYjs: true, freshProcessInjectedStorage: true, nativeDiskTested: false },
    null,
    2,
  ),
)
console.log(dir)
