import { describe, expect, it } from 'vitest'
import {
  createGraphSnapshot,
  linkGraphView,
  MAX_GRAPH_NOTES,
  MAX_GRAPH_LINKS,
  graphOf,
  stepGraphPhysics,
  type LinkGraph,
} from '../../src/core'
import { expectWithinBudget } from '../support/budget'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

// A large library at the graph's limit: as many notes as it shows, ten links each.
const NOTES = MAX_GRAPH_NOTES
const BUDGET_MS = 400

function library(): LinkGraph {
  let seed = 7
  const rand = () => ((seed = (seed * 16_807) % 2_147_483_647) - 1) / 2_147_483_646
  const id = (i: number) => `0192a6f0-0000-7000-8000-${String(i).padStart(12, '0')}`
  const links: [string, string][] = []
  for (let i = 0; i < NOTES; i += 1) {
    for (let l = 0; l < 10; l += 1) links.push([id(i), id(Math.floor(rand() * NOTES))])
  }
  return {
    notes: Array.from({ length: NOTES }, (_, i) => ({ id: id(i), title: `Note ${i}` })),
    links,
  }
}

describe(`the graph of ${NOTES} notes`, () => {
  it(`is built and laid out in under ${BUDGET_MS} ms`, (context) => {
    const graph = library()
    expect(linkGraphView(graph).notes).toHaveLength(NOTES)
    const times: number[] = []
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now()
      linkGraphView(graph)
      times.push(performance.now() - start)
    }
    expectWithinBudget(context, times.sort((a, b) => a - b)[1]!, BUDGET_MS)
  })
})

it('changes the palette of a full graph in a single frame of core work', (context) => {
  const render = createGraphSnapshot(library())
  const first = render()
  const times: number[] = []
  for (const colorMode of ['status', 'quiet', 'tag', 'book', 'status'] as const) {
    const start = performance.now()
    const next = render({ colorMode })
    times.push(performance.now() - start)
    expect(next.edges).toBe(first.edges)
  }
  expectWithinBudget(context, times.sort((a, b) => a - b)[2]!, 16)
})

it('steps the full graph during a live drag within a frame of core work', (context) => {
  const graph = graphOf(library())
  const x = Float64Array.from({ length: NOTES }, (_, i) => (i % 50) * 20)
  const y = Float64Array.from({ length: NOTES }, (_, i) => Math.floor(i / 50) * 20)
  const vx = new Float64Array(NOTES)
  const vy = new Float64Array(NOTES)
  const times: number[] = []
  for (let frame = 0; frame < 14; frame++) {
    x[0] = frame * 4
    const start = performance.now()
    stepGraphPhysics(x, y, vx, vy, graph.edges, 0, 0.35)
    if (frame > 2) times.push(performance.now() - start)
    expect(x[0]).toBe(frame * 4)
    expect(x.every(Number.isFinite) && y.every(Number.isFinite)).toBe(true)
  }
  expectWithinBudget(context, times.sort((a, b) => a - b)[5]!, 16)
})

it('reduces a 10k-note read window with a full UUID link budget before layout', (context) => {
  const id = (i: number) => `0192a6f0-0000-7000-8000-${String(i).padStart(12, '0')}`
  const data: LinkGraph = {
    notes: Array.from({ length: 10_000 }, (_, i) => ({ id: id(i), title: `Note ${i}` })),
    links: Array.from({ length: MAX_GRAPH_LINKS }, (_, i) => [
      id(i % NOTES),
      id((i + 1 + Math.floor(i / NOTES)) % NOTES),
    ]),
  }
  const result = graphOf(data)
  expect(result.notes).toHaveLength(NOTES)
  expect(result.edges).toHaveLength(MAX_GRAPH_LINKS)
  expect(result.capped).toBe(true)
  const times: number[] = []
  for (let pass = 0; pass < 5; pass++) {
    const start = performance.now()
    graphOf(data)
    times.push(performance.now() - start)
  }
  expectWithinBudget(context, times.sort((a, b) => a - b)[2]!, 80)
})

it('refreshes the full graph after unrelated writes without solving the same layout again', async (context) => {
  const storage = tempSqliteAdapter('devot-graph-refresh-')
  const data = library()
  let reads = 0
  const { notes } = coreServices({
    ...storage,
    listLinkGraph: async () => {
      data.notes[0]!.title = 'Refresh ' + ++reads
      return structuredClone(data)
    },
  })
  const options = { snapshotOwner: 17 }
  const initial = await notes.linkGraph(options)
  const times: number[] = []
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    const next = await notes.linkGraph(options)
    times.push(performance.now() - start)
    expect(next.notes.find((n) => n.id === data.notes[0]!.id)?.title).toBe('Refresh ' + (i + 2))
    expect(next.notes.map((n) => [n.id, n.x, n.y])).toEqual(
      initial.notes.map((n) => [n.id, n.x, n.y]),
    )
  }
  notes.releaseGraphSnapshot(options.snapshotOwner)
  expect(reads).toBe(6)
  expectWithinBudget(context, times.sort((a, b) => a - b)[2]!, 70)
})
