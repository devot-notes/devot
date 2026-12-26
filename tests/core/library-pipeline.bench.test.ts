// The workload is deterministic. Durations are observations, with correctness checked on every run.
import { expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  applyAgentEdit,
  BODY,
  createClock,
  createIdGenerator,
  createNoteService,
  newWriter,
  readWrites,
} from '../../src/core'
import { createSyncEngine } from '../../src/core/sync/engine'
import { tempSqliteAdapter } from '../support/sqlite-adapter'
import { FakeTransport, FakeVault } from '../support/sync-fake'

const count = 1000
const milliseconds = (start: number) => Math.round(performance.now() - start)

it('converges after 1,000 agent edits and concurrent owner edits in one long-lived document', () => {
  const agent = new Y.Doc()
  const owner = new Y.Doc()
  agent.clientID = 100
  owner.clientID = 200
  const writer = newWriter('mcp', 'Fixture', 'mcp000000000001')
  const body = agent.getText(BODY)
  body.insert(0, 'project summary\n'.repeat(1500))
  Y.applyUpdate(owner, Y.encodeStateAsUpdate(agent))
  const times: number[] = []
  const initial = Y.encodeStateAsUpdate(agent).length
  const began = performance.now()
  for (let i = 0; i < count; i++) {
    const start = performance.now()
    applyAgentEdit(agent, {
      writer,
      at: 1790000000000 + i,
      markdown: body.toString() + 'agent ' + i + '\n',
    })
    times.push(performance.now() - start)
    if (i % 10 === 9) {
      owner.getText(BODY).insert(0, 'owner ' + i + '\n')
      const left = Y.encodeStateAsUpdate(agent, Y.encodeStateVector(owner))
      const right = Y.encodeStateAsUpdate(owner, Y.encodeStateVector(agent))
      Y.applyUpdate(agent, right)
      Y.applyUpdate(owner, left)
    }
  }
  const elapsed = milliseconds(began)
  expect(body.toString()).toBe(owner.getText(BODY).toString())
  expect(body.toString().match(/^agent /gm)).toHaveLength(count)
  expect(body.toString().match(/^owner /gm)).toHaveLength(count / 10)
  expect(readWrites(owner)).toHaveLength(count)
  const encoded = Y.encodeStateAsUpdate(owner)
  const reopened = new Y.Doc()
  Y.applyUpdate(reopened, encoded)
  expect(readWrites(reopened)).toHaveLength(count)
  times.sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      elapsed,
      agentP50: times[499],
      agentP95: times[949],
      initial,
      final: encoded.length,
      rss: process.memoryUsage.rss(),
    }),
  )
  reopened.destroy()
  owner.destroy()
  agent.destroy()
}, 120000)

it('sends 1,000 seeded notes to a fresh SQLite replica and settles both queues', async () => {
  const vault = new FakeVault()
  function device(name: string) {
    const storage = tempSqliteAdapter('devot-pipeline-' + name + '-')
    const clock = createClock(name)
    const newId = createIdGenerator()
    const notes = createNoteService({ storage, clock, newId })
    const transport = new FakeTransport(vault)
    const engine = createSyncEngine({
      storage,
      sync: storage,
      transport,
      clock,
      newId,
      via: 'icloud',
    })
    return { storage, notes, transport, engine, newId }
  }
  const a = device('mac')
  const b = device('phone')
  try {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const id = a.newId()
      ids.push(id)
      await a.notes.seed(id, 'Report ' + i, null, '- [ ] Review item ' + i)
    }
    const start = performance.now()
    a.engine.start()
    await a.engine.idle()
    await a.engine.syncNow()
    const push = milliseconds(start)
    expect(vault.records.size).toBe(count)
    const pullStart = performance.now()
    b.engine.start()
    await b.engine.idle()
    await b.engine.syncNow()
    const pull = milliseconds(pullStart)
    expect(await b.notes.list()).toHaveLength(count)
    expect((await b.notes.read(ids[999]!)).bodyMd).toBe('- [ ] Review item 999')
    expect(await a.storage.syncPendingCount()).toBe(0)
    expect(await b.storage.syncPendingCount()).toBe(0)
    const bytes = [...vault.records.values()].reduce((n, r) => n + r.plaintext.length, 0)
    console.log(
      JSON.stringify({
        push,
        pull,
        bytes,
        batches: a.transport.batches.length,
        pulls: b.transport.pulls,
        rss: process.memoryUsage.rss(),
      }),
    )
  } finally {
    await Promise.all([a.engine.stop(), b.engine.stop()])
  }
}, 120000)
