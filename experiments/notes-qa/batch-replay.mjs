// Read only the deterministic QA checkpoints emitted by an isolated
// headless test copy. No installed app, IPC or persistent profile.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { open } from './interop/peer.mjs'
import { fixture } from './fixture.mjs'

const kit = process.argv[2]
// The seed module bundles Yjs. Keep its constructors in their own process.
if (process.argv[3] === '--seed') {
  const bytes = Number(process.argv[4])
  assert.ok([204800, 5242880].includes(bytes))
  const { seedState } = await import(pathToFileURL(join(kit, 'seed.mjs')).href)
  const state = seedState('01940000-0000-7000-8000-000000000001', fixture(bytes))
  await new Promise((resolve, reject) =>
    process.stdout.write(state, (error) => (error ? reject(error) : resolve())),
  )
  process.exit(0)
}
const Y = await import('yjs')
const test = readFileSync(join(kit, 'Indent.test.tsx'), 'utf8')
const marker = "console.log('INDENT '"
assert.equal(test.split(marker).length, 2)
const file = 'BatchProof.test.tsx'
writeFileSync(
  join(kit, file),
  test.replace(marker, "console.log('CHECKPOINT '+app.storage()[note.key])\n    " + marker),
  { flag: 'wx' },
)
const result = spawnSync('nsh', ['test', file], { cwd: kit, encoding: 'utf8' })
assert.equal(result.status, 0, result.stderr.slice(-500))
const report = result.stdout + '\n' + result.stderr
const records = report
  .split('\n')
  .filter((s) => s.startsWith('CHECKPOINT '))
  .map((s) => JSON.parse(s.slice(11)))
assert.equal(records.length, 2)
const sha = (body) => createHash('sha256').update(body).digest('hex')
for (const bytes of [204800, 5242880]) {
  const source = fixture(bytes)
  const key = 'org.devot.notes.nshqa.batchqa.v15.' + sha(source)
  const record = records.find((item) => item.key === key)
  assert.equal(record.version, 1)
  const seed = execFileSync(
    process.execPath,
    [import.meta.filename, kit, '--seed', String(bytes)],
    { maxBuffer: bytes + 4096 },
  )
  const rows = source.split('\n')
  for (const i of [0, 2, 4, 6, 7]) rows[i] = '  ' + rows[i]
  const expected = rows.join('\n')
  const delta = Uint8Array.from(record.update)
  const doc = new Y.Doc()
  Y.applyUpdate(doc, seed)
  const yrs = open(seed)
  for (let i = 0; i < 2; i++) {
    Y.applyUpdate(doc, delta)
    yrs.receive(delta)
    assert.ok(doc.getText('body').toString() === expected && yrs.value() === expected)
    assert.ok(!doc.store.pendingDs && !doc.store.pendingStructs)
  }
  writeFileSync(join(kit, 'batch-' + bytes + '.bin'), delta, { flag: 'wx' })
  console.log(
    JSON.stringify({
      bytes,
      update: delta.length,
      seed: sha(source),
      result: sha(expected),
      resultBytes: Buffer.byteLength(expected),
      deliveriesPerEngine: 2,
    }),
  )
}
