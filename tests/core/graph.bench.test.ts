import { describe, expect, it } from 'vitest'
import {
  createGraphSnapshot,
  linkGraphView,
  MAX_GRAPH_NOTES,
  graphOf,
  stepGraphPhysics,
  type LinkGraph,
} from '../../src/core'
import { expectWithinBudget } from '../support/budget'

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
