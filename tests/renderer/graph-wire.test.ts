import { expect, it, vi } from 'vitest'
import type { CoreApi } from '../../src/renderer/src/core.worker'
import type { GraphView } from '../../src/core/graph'
import { toWire } from '../../src/renderer/src/storage/wire'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const exposed = vi.hoisted((): { worker?: CoreApi } => ({}))
vi.mock('comlink', async (original) => ({
  ...(await original<typeof import('comlink')>()),
  expose: (worker: CoreApi) => {
    exposed.worker = worker
  },
}))

it('keeps the worker graph API compatible and transfers only opted-in dense views', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    const storage = tempSqliteAdapter('devot-graph-wire-')
    await core.init(toWire(storage), 'main')
    storage.db.exec(`
      WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i < 99)
      INSERT INTO notes(id,title,title_hlc,ydoc,created_at,updated_at)
      SELECT printf('00000001-0000-7000-8000-%012d',i),'Topic', '',x'',i,i FROM n;
      INSERT INTO links(source_id,target_id)
      SELECT a.id,b.id FROM notes a JOIN notes b ON a.id<>b.id WHERE a.title='Topic' AND b.title='Topic' LIMIT 2500;
    `)
    const options = { snapshotOwner: 11 }
    const legacy = await core.linkGraph(options)
    expect(legacy).toHaveProperty('edges')
    const display = await core.linkGraph({ ...options, reuseSnapshot: true, transferEdges: true })
    expect(display).toHaveProperty('edgeRows')
    const { unpackGraph } = await import('../../src/renderer/src/graph/graphWire')
    expect(unpackGraph(display)).toEqual(legacy)
    expect(await core.linkGraph({ ...options, reuseSnapshot: true })).toEqual(legacy)
    core.releaseGraphSnapshot(11)
  } finally {
    vi.unstubAllGlobals()
  }
})

function mixed(): GraphView {
  const notes: GraphView['notes'] = Array.from({ length: 100 }, (_, i) => ({
    id: 'n' + i,
    title: 'Topic ' + i,
    x: i,
    y: -i,
    kind: i === 98 ? 'tag' : i === 99 ? 'unresolved' : 'note',
    links: 1,
    inLinks: 1,
    outLinks: 0,
    isOrphan: false,
    status: 'none',
    bookId: null,
    tagIds: [],
    color: 'default',
  }))
  const edges: GraphView['edges'] = []
  const links: GraphView['links'] = []
  let semanticCount = 0
  for (let i = 0; i < 2500; i++) {
    const source = i % 97
    const target = source + 1
    if (i % 4 === 0) {
      edges.push({ source: target, target: source, kind: 'link', bidirectional: i % 8 === 0 })
      links.push([source, target])
    } else if (i % 4 === 1) {
      edges.push({ source, target: 98, kind: 'tag', bidirectional: false })
    } else if (i % 4 === 2) {
      edges.push({ source, target, kind: 'semantic', bidirectional: true, score: i / 3001 })
      semanticCount++
    } else {
      edges.push({ source, target: 99, kind: 'link', bidirectional: false })
    }
  }
  return { notes, edges, links, capped: true, linkCount: links.length, semanticCount }
}

it('moves the typed rows through Comlink without detaching any cached graph data', async () => {
  const { transferGraph, unpackGraph } = await import('../../src/renderer/src/graph/graphWire')
  const comlink = await vi.importActual<typeof import('comlink')>('comlink')
  const view = mixed()
  const data = transferGraph(view)
  if (!('edgeRows' in data)) throw new Error('expected a packed graph')
  const channel = new MessageChannel()
  const endpoint = { read: () => data }
  comlink.expose(endpoint, channel.port1)
  const remote = comlink.wrap<typeof endpoint>(channel.port2)
  try {
    const received = await remote.read()
    expect(data.edgeRows.byteLength).toBe(0)
    expect(data.linkRows.byteLength).toBe(0)
    expect(data.scores.byteLength).toBe(0)
    expect(unpackGraph(received)).toEqual(view)
    expect(unpackGraph(transferGraph(view))).toEqual(view)
  } finally {
    remote[comlink.releaseProxy]()
    channel.port1.close()
    channel.port2.close()
  }
})

it('keeps small graphs and out-of-range endpoints on the original lossless path', async () => {
  const { transferGraph, unpackGraph } = await import('../../src/renderer/src/graph/graphWire')
  const view = mixed()
  expect(unpackGraph(view)).toBe(view)
  const small = { ...view, edges: [], links: [], linkCount: 0, semanticCount: 0 }
  expect(transferGraph(small)).toBe(small)
  const full = { ...view, notes: Array.from({ length: 65_536 }, () => view.notes[0]!) }
  full.links[0] = [0, 65_535]
  full.edges[0]!.source = 65_535
  const packed = transferGraph(full)
  expect(packed).toHaveProperty('edgeRows')
  const restored = unpackGraph(packed)
  expect(restored.links[0]).toEqual([0, 65_535])
  expect(restored.edges[0]!.source).toBe(65_535)
  const wide = { ...view, notes: Array.from({ length: 65_537 }, () => view.notes[0]!) }
  expect(transferGraph(wide)).toBe(wide)
  full.edges[0]!.source = 65_536
  expect(transferGraph(full)).toBe(full)
  view.edges[0]!.source = 1
  view.links[0] = [0, 65536]
  expect(transferGraph(view)).toBe(view)
  view.links[0] = [0, 1]
  view.edges[0]!.source = -1
  expect(transferGraph(view)).toBe(view)
})

it('rejects a truncated, corrupt or mismatched frame instead of drawing a different edge', async () => {
  const { transferGraph, unpackGraph } = await import('../../src/renderer/src/graph/graphWire')
  const frame = transferGraph(mixed())
  if (!('edgeRows' in frame)) throw new Error('expected a packed graph')
  expect(() => unpackGraph({ ...frame, edgeRows: frame.edgeRows.slice(1) })).toThrow(
    'E_COMMAND_FAILED',
  )
  expect(() => unpackGraph({ ...frame, linkRows: frame.linkRows.slice(2) })).toThrow(
    'E_COMMAND_FAILED',
  )
  expect(() => unpackGraph({ ...frame, scores: frame.scores.slice(1) })).toThrow('E_COMMAND_FAILED')
  expect(() =>
    unpackGraph({ ...frame, edgeCount: 1 / 3, edgeRows: frame.edgeRows.slice(0, 1) }),
  ).toThrow('E_COMMAND_FAILED')
  expect(() => unpackGraph({ ...frame, scores: null! })).toThrow('E_COMMAND_FAILED')
  expect(() => unpackGraph({ ...frame, notes: [] })).toThrow('E_COMMAND_FAILED')
  frame.edgeRows[2] = 255
  expect(() => unpackGraph(frame)).toThrow('E_COMMAND_FAILED')
})
