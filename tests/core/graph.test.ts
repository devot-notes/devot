import { describe, expect, it, onTestFinished } from 'vitest'
import * as Y from 'yjs'
import {
  BODY,
  createTemplateService,
  createGraphSnapshot,
  graphOf,
  layoutGraph,
  linkGraphView,
  MAX_GRAPH_LINKS,
  MAX_GRAPH_NOTES,
  noteLink,
  stepGraphPhysics,
  type GraphLayoutCache,
  type LinkGraph,
} from '../../src/core'
import { TEMPLATES_BOOK_ID } from '../../src/core/templatesBook'
import { restoreLocalStorage, useMemoryLocalStorage } from '../support/local-storage'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const raw = (links: [string, string][], titles: Record<string, string> = {}): LinkGraph => ({
  notes: [...new Set(links.flat())]
    .sort()
    .map((id) => ({ id, title: titles[id] ?? id.toUpperCase() })),
  links,
})

describe('graphOf', () => {
  it('deduplicates by endpoint identity even when two pairs have the same joined text', () => {
    const data = raw([
      ['a\0b', 'c'],
      ['a', 'b\0c'],
      ['a', 'b\0c'],
      ['b\0c', 'a'],
    ])
    const graph = graphOf(data, { showOrphans: false })
    expect(graph.notes.map((n) => [n.id, n.inLinks, n.outLinks])).toEqual([
      ['a', 1, 1],
      ['a\0b', 0, 1],
      ['b\0c', 1, 1],
      ['c', 1, 0],
    ])
    expect(graph.edges.map((edge) => edge.bidirectional)).toEqual([false, true])
    const single = graphOf(
      { ...data, links: [['a\0b', 'c']] },
      {
        showSemantic: true,
        semanticEdges: [
          { source: 'a', target: 'b\0c', score: 0.9 },
          { source: 'b\0c', target: 'a', score: 0.8 },
          { source: 'c', target: 'a\0b', score: 0.7 },
        ],
      },
    )
    expect(single.semanticCount).toBe(1)
    expect(single.edges.at(-1)).toMatchObject({
      source: 0,
      target: 2,
      kind: 'semantic',
      score: 0.9,
    })
  })

  it('uses the last metadata row, keeps endpoints outside that window and ignores self-links', () => {
    const graph = graphOf(
      {
        notes: [
          { id: 'a', title: 'Old' },
          { id: 'a', title: 'Latest' },
          { id: 'b', title: 'Self' },
        ],
        links: [
          ['a', 'x'],
          ['y', 'a'],
          ['b', 'b'],
        ],
      },
      { showOrphans: false },
    )
    expect(graph.notes.map((n) => [n.id, n.title, n.links])).toEqual([
      ['a', 'Latest', 2],
      ['x', '', 1],
      ['y', '', 1],
    ])
  })

  it('makes each link one undirected edge between the notes, counting their links', () => {
    const graph = graphOf(
      raw([
        ['a', 'b'],
        ['b', 'a'],
        ['b', 'c'],
      ]),
    )
    expect(graph.notes.map((n) => [n.id, n.title, n.links])).toEqual([
      ['a', 'A', 1],
      ['b', 'B', 2],
      ['c', 'C', 1],
    ])
    expect(graph.links).toEqual([
      [0, 1],
      [1, 2],
    ])
    expect(graph.capped).toBe(false)
  })

  it('keeps only the notes within two links of the focus, or the focus alone', () => {
    const links: [string, string][] = [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['x', 'y'],
    ]
    expect(graphOf(raw(links), { focus: 'a' }).notes.map((n) => n.id)).toEqual(['a', 'b', 'c'])
    const alone = graphOf(raw(links), { focus: 'lone', focusTitle: 'Lone' })
    expect(alone.notes.map((n) => [n.id, n.title, n.links])).toEqual([['lone', 'Lone', 0]])
    expect(alone.links).toEqual([])
  })

  it('supports orphans, directed/bidirectional edges, depth/direction, filters, tags, unresolved and semantic edges', () => {
    const data: LinkGraph = {
      notes: [
        { id: 'a', title: 'Alpha', bookId: 'b1', status: 'active', pinned: true, tagIds: ['t1'] },
        {
          id: 'b',
          title: 'Beta',
          bookId: 'b1',
          status: 'completed',
          pinned: false,
          tagIds: ['t1'],
        },
        { id: 'c', title: 'Gamma', bookId: 'b2', status: 'dropped', pinned: false, tagIds: [] },
        { id: 'o', title: 'Orphan', bookId: 'b2', status: 'none', pinned: false, tagIds: [] },
      ],
      links: [
        ['a', 'b'],
        ['b', 'a'],
        ['b', 'c'],
      ],
      unresolved: [['a', 'missing-target-id']],
    }
    const books = [
      {
        id: 'b1',
        name: 'Architecture',
        parentId: null,
        iconColor: 'blue' as const,
        deletedAt: null,
      },
      { id: 'b2', name: 'Inbox', parentId: null, iconColor: 'orange' as const, deletedAt: null },
    ]
    const tags = [{ id: 't1', name: 'graph', color: 'purple' as const, deletedAt: null }]
    const semanticEdges = [
      { source: 'a', target: 'o', score: 0.85 },
      { source: 'a', target: 'b', score: 0.99 }, // already explicitly linked -> ignored
    ]

    const full = graphOf(data, {
      books,
      tags,
      semanticEdges,
      showOrphans: true,
      showTags: true,
      showUnresolved: true,
      showSemantic: true,
      colorMode: 'book',
    })
    expect(full.notes.find((n) => n.id === 'o')?.isOrphan).toBe(true)
    expect(full.notes.find((n) => n.id === 'a')?.color).toBe('palette:blue')
    expect(full.notes.find((n) => n.id === 'tag:t1')?.kind).toBe('tag')
    expect(full.notes.find((n) => n.id === 'unresolved:missing-target-id')?.kind).toBe('unresolved')
    const ab = full.edges.find(
      (e) =>
        e.kind === 'link' && full.notes[e.source]?.id === 'a' && full.notes[e.target]?.id === 'b',
    )
    expect(ab?.bidirectional).toBe(true)
    expect(full.semanticCount).toBe(1)

    const noOrphans = graphOf(data, { books, tags, showOrphans: false })
    expect(noOrphans.notes.map((n) => n.id)).toEqual(['a', 'b', 'c'])

    const filtered = graphOf(data, { books, tags, query: 'book:Architecture -status:completed' })
    expect(filtered.notes.map((n) => n.id)).toEqual(['a'])

    const outOnly = graphOf(data, { focus: 'b', depth: 1, incoming: false, outgoing: true })
    expect(outOnly.notes.map((n) => n.id)).toEqual(['a', 'b', 'c'])
    const inOnly = graphOf(data, { focus: 'c', depth: 1, incoming: true, outgoing: false })
    expect(inOnly.notes.map((n) => n.id)).toEqual(['b', 'c'])

    const statusColored = graphOf(data, { books, tags, colorMode: 'status' })
    expect(statusColored.notes.find((n) => n.id === 'a')?.color).toBe('status:active')
    const tagColored = graphOf(data, { books, tags, colorMode: 'tag' })
    expect(tagColored.notes.find((n) => n.id === 'a')?.color).toBe('palette:purple')
  })

  it('breaks cap ties by ID across arbitrary input orders and returns stable indices', () => {
    const data = raw([
      ['f', 'z'],
      ['a', 'f'],
      ['b', 'f'],
      ['b', 'f'],
      ['z', 'H'],
      ['b', 'H'],
      ['H', 'u'],
      ['H', 'v'],
    ])
    data.notes.push({ id: 'q', title: 'Peer' })
    data.notes.reverse()
    const semanticEdges = [{ source: 'f', target: 'q', score: 0.9 }]
    for (const focus of [{ focus: 'f' }, { retainFocus: 'f' }]) {
      const ranked = ['f', 'b', 'z', 'a', 'q', 'H']
      for (let limit = 0; limit <= ranked.length; limit++) {
        const graph = graphOf(data, { ...focus, limit, showSemantic: true, semanticEdges })
        expect(graph.notes.map((n) => n.id)).toEqual(ranked.slice(0, limit).sort())
        for (const { source, target, kind } of graph.edges) {
          const pair = [graph.notes[source]!.id, graph.notes[target]!.id]
          expect(kind === 'semantic' ? [['f', 'q']] : data.links).toContainEqual(pair)
        }
      }
    }
  })

  it('keeps the most linked notes past the limit, the focus always, and says it is capped', () => {
    const links: [string, string][] = [
      ['hub', 'a'],
      ['hub', 'b'],
      ['hub', 'c'],
      ['d', 'e'],
    ]
    const graph = graphOf(raw(links), { limit: 2 })
    expect(graph.capped).toBe(true)
    expect(graph.notes.map((n) => n.id)).toEqual(['a', 'hub'])
    const local = graphOf(raw(links), { focus: 'c', limit: 2 })
    expect(local.notes.map((n) => n.id)).toContain('c')
    expect(
      graphOf(
        raw(Array.from({ length: MAX_GRAPH_LINKS }, (_, i) => [`n${i}`, 'z'] as [string, string])),
      ).capped,
    ).toBe(true)
  })
})

describe('layoutGraph', () => {
  it('is the same every time and centres on the origin', () => {
    const links: [number, number][] = [
      [0, 1],
      [1, 2],
      [2, 0],
      [3, 4],
    ]
    const one = layoutGraph(6, links)
    const two = layoutGraph(6, links)
    expect([...one.x]).toEqual([...two.x])
    const mean = [...one.x].reduce((a, b) => a + b, 0) / 6
    expect(Math.abs(mean)).toBeLessThan(1e-6)
  })

  it('preserves the spring law for both plain links and weighted graph edges', () => {
    const links = Array.from(
      { length: 120 },
      (_, i) => [i % 32, (i + 1 + Math.floor(i / 32)) % 32] as const,
    )
    const edges = links.map(([source, target]) => ({ source, target, kind: 'link' as const }))
    const forces = { distance: 102, link: 0.45, repel: 1.5, center: 0.85 }
    const expected = layoutGraph(32, links, forces)
    expect(layoutGraph(32, edges, forces)).toEqual(expected)
    expect(
      layoutGraph(
        32,
        edges.map((edge) => ({ ...edge, kind: 'semantic' })),
        forces,
      ),
    ).not.toEqual(expected)
    expect(
      layoutGraph(
        32,
        edges.map((edge) => ({ ...edge, kind: 'tag' })),
        forces,
      ),
    ).not.toEqual(expected)
  })

  it('keeps disconnected components at the scale of the main graph through a drag', () => {
    const n = 360
    const edges = Array.from({ length: n }, (_, source) =>
      [1, 7, 63, 137].map((step) => ({
        source,
        target: (source + step) % n,
        kind: 'link' as const,
        bidirectional: false,
      })),
    ).flat()
    edges.push({ source: n, target: n + 1, kind: 'link', bidirectional: false })
    const { x, y } = layoutGraph(n + 3, edges)
    const radius = (i: number) => Math.hypot(x[i]!, y[i]!)
    const mainRadius = Math.max(...Array.from({ length: n }, (_, i) => radius(i)))
    const outlyingRadius = () => Math.max(radius(n), radius(n + 1), radius(n + 2))
    expect(outlyingRadius()).toBeLessThan(mainRadius * 2.5)

    const vx = new Float64Array(x.length)
    const vy = new Float64Array(y.length)
    let alpha = 0.5
    for (let i = 0; i < 45; i++) alpha = stepGraphPhysics(x, y, vx, vy, edges, 0, alpha)
    // Starting the drag simulation should not blow up the settled layout.
    expect(outlyingRadius()).toBeLessThan(mainRadius * 2.5)
    expect(Math.max(...Array.from({ length: n }, (_, i) => radius(i)))).toBeLessThan(
      mainRadius * 1.3,
    )
  })

  it('puts linked notes nearer each other than notes linked to nothing', () => {
    const { x, y } = layoutGraph(12, [[0, 1]])
    const d = (a: number, b: number) => Math.hypot(x[a]! - x[b]!, y[a]! - y[b]!)
    const others: number[] = []
    for (let i = 2; i < 12; i += 1) others.push(d(0, i))
    expect(d(0, 1)).toBeLessThan(Math.min(...others))
    expect([...x, ...y].every(Number.isFinite)).toBe(true)
  })
})

describe('the link graph of a library', () => {
  it.each(['sqlite', 'memory'])(
    'links live notes outside Templates, respecting indexed selections in %s',
    async (kind) => {
      useMemoryLocalStorage()
      onTestFinished(restoreLocalStorage)
      const storage =
        kind === 'sqlite'
          ? tempSqliteAdapter('devot-graph-')
          : (await import('../../src/renderer/src/storage/memory')).memoryStorage
      const { clock, newId, notes, books, tags } = coreServices(storage)
      const templates = createTemplateService({ storage, notes, books, tags, clock, newId })
      const write = async (id: string, text: string) => {
        const opened = await notes.open(id)
        const doc = new Y.Doc()
        Y.applyUpdate(doc, opened.state)
        const before = Y.encodeStateVector(doc)
        doc.getText(BODY).insert(0, text)
        await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
        await notes.flush()
      }
      const a = await notes.create('Alpha')
      const b = await notes.create('Beta')
      const gone = await notes.create('Gone')
      const lone = await notes.create('Lone')
      const template = await templates.create('Template')
      await write(a, `${noteLink('Beta', b)} ${noteLink('Gone', gone)}`)
      await write(template, noteLink('Alpha', a))
      await notes.trash(gone)
      expect(await notes.linkSource(a, b)).toMatchObject({
        noteId: a,
        targetId: b,
        at: 7,
        bookId: null,
      })
      expect(await notes.linkSource(a, gone)).toBeNull()
      expect(await notes.linkSource(b, a)).toBeNull()
      expect(await notes.linkSource(template, a)).toBeNull()
      expect(await notes.linkSource(a, b, ['elsewhere'])).toBeNull()
      expect(await notes.linkSource(a, b, [])).toBeNull()
      await write(lone, 'Shared habitat ' + 'w'.repeat(12000))
      const compare = await notes.compareGraphNotes(lone, b)
      expect(compare?.map((n) => n.id)).toEqual([lone, b])
      expect(compare?.[0]?.excerpt).toMatch(/^Shared habitat/)
      expect(compare?.[0]?.excerpt.length).toBeLessThanOrEqual(200)
      expect(await notes.compareGraphNotes(lone, gone)).toBeNull()
      expect(await notes.compareGraphNotes(template, lone)).toBeNull()
      expect(await notes.compareGraphNotes(a, lone, [])).toBeNull()
      expect(await notes.compareGraphNotes(lone, lone)).toBeNull()
      expect((await notes.graphRoute(a, b, true)).notes.map((n) => n.id).sort()).toEqual(
        [a, b].sort(),
      )
      expect((await notes.graphRoute(b, a, true)).notes).toHaveLength(0)
      expect((await notes.graphRoute(b, a, false)).notes).toHaveLength(2)
      expect((await notes.graphRoute(a, b, false, [])).notes).toHaveLength(0)
      expect((await notes.graphRoute(template, a, false)).notes).toHaveLength(0)
      expect((await notes.graphRoute(a, gone, false)).notes).toHaveLength(0)

      const graph = await notes.linkGraph({ showOrphans: false })
      expect(graph.notes.map((n) => n.title).sort()).toEqual(['Alpha', 'Beta'])
      expect(graph.links).toHaveLength(1)
      const withOrphans = await notes.linkGraph({ showOrphans: true })
      expect(withOrphans.notes.map((n) => n.title).sort()).toEqual(['Alpha', 'Beta', 'Lone'])
      const window = await storage.listLinkGraph(TEMPLATES_BOOK_ID, 1, {
        ids: [a, lone, template, gone],
        direction: 'inside',
      })
      expect(window.notes.map((n) => n.title).sort()).toEqual(['Alpha', 'Lone'])
      expect(window.links).toEqual([])
      expect(window.unresolved).toEqual([[a, gone]])
      expect(window.linksCapped).toBe(false)
      const inbound = await storage.listLinkGraph(TEMPLATES_BOOK_ID, 1, {
        ids: [b],
        direction: 'incoming',
      })
      expect(inbound.links).toEqual([[a, b]])
      expect(inbound.linksCapped).toBe(false)
      expect(inbound.notes.map((n) => n.title).sort()).toEqual(['Alpha', 'Beta'])
      const noLiveTargets = await storage.listLinkGraph(TEMPLATES_BOOK_ID, 1, {
        ids: [gone, template],
        direction: 'both',
      })
      expect(noLiveTargets.notes).toEqual([])
      expect(noLiveTargets.links).toEqual([])
      expect(noLiveTargets.unresolved).toEqual([])
      const outbound = await storage.listLinkGraph(TEMPLATES_BOOK_ID, 1, {
        ids: [a],
        direction: 'outgoing',
      })
      expect(outbound.linksCapped).toBe(true)
      expect(outbound.links.length + outbound.unresolved!.length).toBe(1)
      const local = await notes.linkGraph(lone)
      expect(local.notes.map((n) => n.title)).toEqual(['Lone'])
    },
  )

  it('searches beyond the canvas with pending links added or removed on an intermediate note', async () => {
    const storage = tempSqliteAdapter('devot-graph-route-')
    const { notes } = coreServices(storage, { saveDelayMs: 60_000 })
    const a = await notes.create('Alpha')
    const b = await notes.create('Beta')
    const c = await notes.create('Gamma')
    const edit = async (id: string, text: string) => {
      const doc = new Y.Doc()
      Y.applyUpdate(doc, (await notes.open(id)).state)
      const before = Y.encodeStateVector(doc)
      const body = doc.getText(BODY)
      body.delete(0, body.length)
      body.insert(0, text)
      await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
    }
    try {
      await edit(a, noteLink('Beta', b))
      await notes.flush()
      await edit(b, noteLink('Gamma', c))
      expect((await notes.graphRoute(a, c, true)).links).toHaveLength(2)
      await edit(b, 'No link')
      expect((await notes.graphRoute(a, c, true)).notes).toEqual([])
    } finally {
      await notes.flush()
    }
  })

  it('rejects linkGraph when a pending dirty note save fails instead of returning stale topology', async () => {
    const base = tempSqliteAdapter('devot-graph-fail-')
    let failWrites = false
    const storage = {
      ...base,
      putNote: async (...args: Parameters<typeof base.putNote>) => {
        if (failWrites) throw new Error('E_DISK_FULL')
        return base.putNote(...args)
      },
    }
    const { notes } = coreServices(storage)
    const a = await notes.create('Alpha')
    const b = await notes.create('Beta')
    const opened = await notes.open(a)
    const doc = new Y.Doc()
    Y.applyUpdate(doc, opened.state)
    const before = Y.encodeStateVector(doc)
    doc.getText(BODY).insert(0, noteLink('Beta', b))
    try {
      failWrites = true
      await notes.applyUpdate(a, Y.encodeStateAsUpdate(doc, before))
      await expect(notes.linkGraph()).rejects.toThrow('E_DISK_FULL')
      await expect(notes.graphRoute(a, b, true)).rejects.toThrow('E_DISK_FULL')
    } finally {
      failWrites = false
    }
    // The save retries now that writes succeed; none is left pending past teardown.
    await notes.flush()
    const graph = await notes.linkGraph()
    expect(graph.notes.map((n) => n.title).sort()).toEqual(['Alpha', 'Beta'])
    expect(graph.links).toHaveLength(1)
  })

  it('returns an empty graph, without throwing, for a bookId: naming only Templates', async () => {
    const storage = tempSqliteAdapter('devot-graph-templates-query-')
    const { notes } = coreServices(storage)
    const a = await notes.create('Alpha')
    const b = await notes.create('Beta')
    const opened = await notes.open(a)
    const doc = new Y.Doc()
    Y.applyUpdate(doc, opened.state)
    const before = Y.encodeStateVector(doc)
    doc.getText(BODY).insert(0, `quantum ${noteLink('Beta', b)}`)
    await notes.applyUpdate(a, Y.encodeStateAsUpdate(doc, before))
    await notes.flush()

    const graph = await notes.linkGraph({ query: `bookId:${TEMPLATES_BOOK_ID} body:quantum` })
    expect(graph.notes).toEqual([])
    expect(graph.links).toEqual([])
  })

  it('scopes body: search to the workspace before limiting', async () => {
    const base = tempSqliteAdapter('devot-graph-workspace-search-')
    const seen: { sets: { ids: string[] }[]; limit: number }[] = []
    const storage = {
      ...base,
      searchGraphNoteIds: async (query: Parameters<typeof base.searchNotes>[0], limit: number) => {
        seen.push({ sets: query.sets, limit })
        return (await base.searchNotes(query, limit)).map((n) => n.id)
      },
    }
    const { notes, books } = coreServices(storage)
    const inside = await books.create('Inside', null)
    const outside = await books.create('Outside', null)
    const inNote = await notes.create('Inner', inside)
    const outNote = await notes.create('Outer', outside)
    for (const id of [inNote, outNote]) {
      const opened = await notes.open(id)
      const doc = new Y.Doc()
      Y.applyUpdate(doc, opened.state)
      const before = Y.encodeStateVector(doc)
      doc.getText(BODY).insert(0, 'quantum physics')
      await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
    }
    await notes.flush()

    const graph = await notes.linkGraph({
      query: 'body:quantum',
      workspaceBookIds: [inside],
      showOrphans: true,
    })
    expect(graph.notes.map((n) => n.title)).toEqual(['Inner'])
    expect(seen).toHaveLength(1)
    expect(seen[0]!.sets.some((set) => set.ids.length === 1 && set.ids[0] === inside)).toBe(true)
  })

  it('supports body: search filtering against note bodies without matching titles', async () => {
    const storage = tempSqliteAdapter('devot-graph-body-')
    const { notes } = coreServices(storage)
    const write = async (id: string, text: string) => {
      const opened = await notes.open(id)
      const doc = new Y.Doc()
      Y.applyUpdate(doc, opened.state)
      const before = Y.encodeStateVector(doc)
      doc.getText(BODY).insert(0, text)
      await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
      await notes.flush()
    }
    const titleOnly = await notes.create('Quantum')
    const bodyMatch = await notes.create('Summary')
    await write(titleOnly, 'Nothing special here')
    await write(bodyMatch, 'Mentions quantum physics in body')

    const graph = await notes.linkGraph({ query: 'body:quantum' })
    expect(graph.notes.map((n) => n.title)).toEqual(['Summary'])
    await write(bodyMatch, '- [x] ship\n')
    const states = await notes.linkGraph({ query: 'has:done' })
    expect(states.notes.map((n) => n.id)).toEqual([bodyMatch])
    const tasks = await notes.linkGraph({ query: 'task-done:ship' })
    expect(tasks.notes.map((n) => n.id)).toEqual([bodyMatch])
    expect((await notes.linkGraph({ query: 'line:(ship physics)' })).notes).toEqual([])
    await write(bodyMatch, 'devot://note/' + titleOnly + '\n')
    const links = await notes.linkGraph({ query: 'link:' + titleOnly })
    expect(links.notes.map((n) => n.id)).toEqual([bodyMatch])
    const inverse = await notes.linkGraph({ query: '-link:' + titleOnly })
    expect(inverse.notes.map((n) => n.id)).toEqual([titleOnly])
    const sources = await notes.linkGraph({ query: 'link:' + titleOnly + ' task-done:ship' })
    expect(sources.notes.map((n) => n.id)).toEqual([bodyMatch])
    await write(bodyMatch, '---\nphase: active\n---\n')
    const properties = await notes.linkGraph({ query: 'property:phase=active' })
    expect(properties.notes.map((n) => n.id)).toEqual([bodyMatch])
    const union = await notes.linkGraph({ query: 'body:quantum OR title:Quantum' })
    expect(union.notes.map((n) => n.title).sort()).toEqual(['Quantum', 'Summary'])
  })
})

describe('graphOf audit regressions', () => {
  it('respects the shared edge limit for dense tag groups without displaying half a group', () => {
    const tags = Array.from({ length: 75 }, (_, i) => ({
      id: 't' + i,
      name: 'Topic ' + i,
      color: null,
      deletedAt: null,
    }))
    const tagIds = tags.map((t) => t.id)
    const notes = Array.from({ length: 501 }, (_, i) => ({
      id: 'n' + i,
      title: 'Note ' + i,
      tagIds,
    }))
    const graph = graphOf({ notes, links: [] }, { tags, showTags: true })
    expect(graph.capped).toBe(true)
    expect(graph.edges.length).toBe(Math.floor(MAX_GRAPH_LINKS / notes.length) * notes.length)
    for (const tag of graph.notes.filter((n) => n.kind === 'tag'))
      expect(tag.links).toBe(notes.length)
  })

  it('does not flag an exact edge window unless an added layer exceeds it', () => {
    const notes = Array.from({ length: 201 }, (_, i) => ({
      id: 'n' + i,
      title: 'N',
      tagIds: ['t'],
    }))
    const links = Array.from({ length: MAX_GRAPH_LINKS }, (_, i) => {
      const source = Math.floor(i / 100)
      const target = (source + 1 + (i % 100)) % notes.length
      return [notes[source]!.id, notes[target]!.id] as [string, string]
    })
    const data = { notes, links, linksCapped: false }
    expect(graphOf(data).capped).toBe(false)
    const tagged = graphOf(data, {
      showTags: true,
      tags: [{ id: 't', name: 'Topic', color: null, deletedAt: null }],
    })
    expect(tagged.capped).toBe(true)
    expect(tagged.edges).toHaveLength(MAX_GRAPH_LINKS)
    expect(tagged.notes).toHaveLength(notes.length)
  })

  it('cannot raise the display budget with a caller-supplied limit', () => {
    const notes = Array.from({ length: MAX_GRAPH_NOTES + 2 }, (_, i) => ({
      id: 'n' + i,
      title: 'Note ' + i,
    }))
    const graph = graphOf({ notes, links: [] }, { limit: MAX_GRAPH_NOTES + 100 })
    expect(graph.capped).toBe(true)
    expect(graph.notes).toHaveLength(MAX_GRAPH_NOTES)
  })

  it('enforces total node limit across notes, unresolved targets and tag nodes and flags capped', () => {
    const view = graphOf(
      {
        notes: [{ id: 'a', title: 'Alpha', tagIds: ['t1', 't2'] }],
        links: [],
        unresolved: [
          ['a', 'missing-1'],
          ['a', 'missing-2'],
        ],
      },
      {
        limit: 2,
        showUnresolved: true,
        showTags: true,
        tags: [
          { id: 't1', name: 'One', color: null, deletedAt: null },
          { id: 't2', name: 'Two', color: null, deletedAt: null },
        ],
      },
    )
    expect(view.notes.length).toBeLessThanOrEqual(2)
    expect(view.capped).toBe(true)
  })

  it('matches tag names exactly (tag:art does not match Earth) and body: does not match title', () => {
    const data: LinkGraph = {
      notes: [
        { id: 'a', title: 'Earth', tagIds: ['t-earth'] },
        { id: 'b', title: 'Gallery', tagIds: ['t-art'] },
      ],
      links: [],
    }
    const tags = [
      { id: 't-earth', name: 'Earth', color: null, deletedAt: null },
      { id: 't-art', name: 'art', color: null, deletedAt: null },
    ]
    const byTag = graphOf(data, { query: 'tag:art', tags })
    expect(byTag.notes.map((n) => n.id)).toEqual(['b'])

    const byBody = graphOf(data, { query: 'body:Earth', tags })
    expect(byBody.notes).toHaveLength(0)
  })

  it('applies local direction before collapsing reciprocal links and keeps spanning path when neighborLinks is off', () => {
    // Reciprocal pair a <-> b with incoming disabled must only keep outgoing a -> b (not bidirectional).
    const dirView = graphOf(
      {
        notes: [
          { id: 'a', title: 'A' },
          { id: 'b', title: 'B' },
        ],
        links: [
          ['a', 'b'],
          ['b', 'a'],
        ],
      },
      { focus: 'a', depth: 1, incoming: false, outgoing: true },
    )
    expect(dirView.edges).toHaveLength(1)
    expect(dirView.edges[0]!.bidirectional).toBe(false)
    expect(dirView.notes[dirView.edges[0]!.source]!.id).toBe('a')
    expect(dirView.notes[dirView.edges[0]!.target]!.id).toBe('b')

    // 2-hop chain a -> b -> c with lateral neighbor link b -> d (where a -> d too):
    // disabling neighborLinks keeps b -> c (so c is not orphaned) while removing b -> d.
    const chainView = graphOf(
      {
        notes: [
          { id: 'a', title: 'Focus' },
          { id: 'b', title: 'Hop1A' },
          { id: 'd', title: 'Hop1B' },
          { id: 'c', title: 'Hop2' },
        ],
        links: [
          ['a', 'b'],
          ['a', 'd'],
          ['b', 'd'],
          ['b', 'c'],
        ],
      },
      { focus: 'a', depth: 2, neighborLinks: false },
    )
    const cNode = chainView.notes.find((n) => n.id === 'c')!
    expect(cNode.isOrphan).toBe(false)
    const edgePairs = chainView.edges.map(
      (e) => `${chainView.notes[e.source]!.id}->${chainView.notes[e.target]!.id}`,
    )
    expect(edgePairs).toContain('b->c')
    expect(edgePairs).not.toContain('b->d')
  })

  it('retains global focus node even when capped by limit', () => {
    const view = graphOf(
      {
        notes: [
          { id: 'hub1', title: 'Hub1' },
          { id: 'hub2', title: 'Hub2' },
          { id: 'leaf', title: 'Leaf' },
        ],
        links: [['hub1', 'hub2']],
      },
      { limit: 2, retainFocus: 'leaf' },
    )
    expect(view.capped).toBe(true)
    expect(view.notes.map((n) => n.id)).toContain('leaf')
  })
})

describe('stepGraphPhysics', () => {
  it('opens the quadrant exactly on the distance boundary and groups it beyond', () => {
    // Width 54. The two right-hand notes have centre (60,84), exactly
    // 60 units away from the left note and farther from the origin.
    const x = Float64Array.of(0, 60, 60, 0)
    const y = Float64Array.of(0, 60, 108, 84)
    const vx = new Float64Array(4)
    const vy = new Float64Array(4)
    stepGraphPhysics(x, y, vx, vy, [], -1, 0.5)
    const scale = 56 * 56 * 0.015 * 0.5 * 0.78
    expect(vx[3]).toBeCloseTo((-60 * 2 * scale) / (60 ** 2 + 24 ** 2), 13)
    expect(vx[0]).toBeCloseTo((-60 * 2 * scale) / (60 ** 2 + 84 ** 2), 13)
  })

  it('counts only the other occupants of each coincident leaf after subdivision', () => {
    const x = Float64Array.of(0, 90, 0, 0, 90)
    const y = Float64Array.of(0, 0, 0, 90, 0)
    const vx = new Float64Array(5)
    const vy = new Float64Array(5)
    stepGraphPhysics(x, y, vx, vy, [], 3, 0.5)
    // Compare on axes with zero gravity. Each overlapping pair gets
    // one separation impulse in addition to the distant cells' repulsion.
    const scale = 56 * 56 * 0.015 * 0.5 * 0.78
    const distance2 = (i: number) => (i - 6) ** 2 + (i - 5) ** 2 + 4
    for (const i of [0, 2]) {
      expect(vx[i]).toBeCloseTo(((i - 6) / distance2(i) - 2 / 90) * scale, 13)
    }
    for (const i of [1, 4]) {
      expect(vy[i]).toBeCloseTo(((i - 5) / distance2(i) - 1 / 180) * scale, 13)
    }
    expect([x[3], y[3], vx[3], vy[3]]).toEqual([0, 90, 0, 0])
  })

  it('separates all unpinned notes when a zoomed-out layout rounds them to the same place', () => {
    const n = 12
    const x = new Float64Array(n)
    const y = new Float64Array(n)
    const vx = new Float64Array(n)
    const vy = new Float64Array(n)
    stepGraphPhysics(x, y, vx, vy, [], -1, 0.35)
    for (let i = 0; i < n; i++) expect(Math.hypot(x[i]!, y[i]!)).toBeGreaterThan(0)
    // A reused tree must lose the previous frame's collision membership.
    const fresh = [x.slice(), y.slice(), vx.slice(), vy.slice()] as const
    stepGraphPhysics(x, y, vx, vy, [], 0, 0.3)
    stepGraphPhysics(...fresh, [], 0, 0.3)
    expect([x, y, vx, vy]).toEqual(fresh)
  })

  it('keeps tightly clustered pairs finite even when the tree needs more than four cells per point', () => {
    const count = 256
    const x = Float64Array.from({ length: count }, (_, i) => Math.floor(i / 2) + (i % 2) * 0.00001)
    const y = new Float64Array(count)
    const vx = new Float64Array(count)
    const vy = new Float64Array(count)
    for (let i = 0; i < 3; i++) {
      stepGraphPhysics(x, y, vx, vy, [], -1, 0.5)
      expect([x, y, vx, vy].every((values) => values.every(Number.isFinite))).toBe(true)
    }
  })

  it('keeps the pinned node fixed while moving neighbors and cooling alpha', () => {
    const x = new Float64Array([0, 200])
    const y = new Float64Array([0, 0])
    const vx = new Float64Array(2)
    const vy = new Float64Array(2)
    const edges = [{ source: 0, target: 1, kind: 'link' as const, bidirectional: false }]
    const next = stepGraphPhysics(x, y, vx, vy, edges, 0, 0.5)
    expect(x[0]).toBe(0)
    expect(y[0]).toBe(0)
    expect(x[1]!).toBeLessThan(200)
    expect(next).toBeGreaterThan(0)
    const cooled = stepGraphPhysics(x, y, vx, vy, edges, -1, 0.5)
    expect(cooled).toBeLessThan(0.5)
  })
})

describe('linkGraphView', () => {
  it('gives every note a whole-number place', () => {
    const view = linkGraphView(
      raw([
        ['a', 'b'],
        ['b', 'c'],
      ]),
    )
    expect(view.notes.every((n) => Number.isInteger(n.x) && Number.isInteger(n.y))).toBe(true)
  })
})

describe('graph snapshot layout reuse', () => {
  it('reuses only the numeric solution and never stale metadata, dragged positions or edge indices', () => {
    const cache: GraphLayoutCache = {}
    const chain = raw([
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
    ])
    const first = createGraphSnapshot(chain, {}, cache)()
    const initial = cache.current
    expect(initial).toBeDefined()
    first.notes[1]!.x = 99_999
    first.edges[1]!.source = 3
    const same = structuredClone(chain)
    same.notes[1]!.title = 'Renamed'
    const updated = createGraphSnapshot(same, {}, cache)()
    expect(cache.current).toBe(initial)
    expect(updated).toEqual(linkGraphView(same))

    // Index geometry is deterministic. IDs may change after a deletion or
    // restore, but the result must still match a full solve for the new IDs.
    const replacement = raw([
      ['e', 'f'],
      ['f', 'g'],
      ['g', 'h'],
    ])
    expect(createGraphSnapshot(replacement, {}, cache)()).toEqual(linkGraphView(replacement))
    const changed = raw([
      ['a', 'b'],
      ['b', 'd'],
      ['c', 'd'],
    ])
    expect(createGraphSnapshot(changed, {}, cache)()).toEqual(linkGraphView(changed))
    expect(cache.current).not.toBe(initial)
    const semantic = { semanticEdges: [{ source: 'b', target: 'c', score: 0.95 }] }
    const input = { ...chain, links: [chain.links[0]!, chain.links[2]!] }
    const render = createGraphSnapshot(input, semantic, cache)
    for (const options of [
      { showSemantic: true },
      { showSemantic: true, forces: { distance: 121 } },
      { showSemantic: true, forces: { repel: 2.5 } },
      { showSemantic: true, forces: { center: 2 } },
      { showSemantic: true, forces: { link: 0.6 } },
      { showSemantic: false },
      { query: 'title:A' },
      { focus: 'd' },
    ]) {
      expect(render(options)).toEqual(linkGraphView(input, { ...options, ...semantic }))
    }
  })

  it('checks the kind and order of every spring and bounds retained bytes at both graph limits', () => {
    const cache: GraphLayoutCache = {}
    const graph = raw([
      ['a', 'b'],
      ['b', 'c'],
    ])
    const start = linkGraphView(graph, {}, cache)
    const first = cache.current!
    const partial = { ...graph, links: graph.links.slice(0, 1) }
    const overlay = {
      showSemantic: true,
      semanticEdges: [{ source: 'b', target: 'c', score: 0.95 }],
    }
    const mixed = linkGraphView(partial, overlay, cache)
    expect(mixed.edges.map(({ source, target }) => [source, target])).toEqual(start.links)
    expect(mixed).toEqual(linkGraphView(partial, overlay))
    expect(cache.current).not.toBe(first)
    linkGraphView(graph, {}, cache)
    const second = cache.current
    const shuffled = { ...graph, links: [...graph.links].reverse() }
    expect(linkGraphView(shuffled, {}, cache)).toEqual(linkGraphView(shuffled))
    expect(cache.current).not.toBe(second)
    const bytes =
      first.springs.endpoints.byteLength +
      first.springs.weights.byteLength +
      first.x.byteLength +
      first.y.byteLength
    expect(bytes).toBe(16 * (start.edges.length + start.notes.length))
    expect(16 * (MAX_GRAPH_LINKS + MAX_GRAPH_NOTES)).toBeLessThanOrEqual(350_000)
  })

  it('recolors without re-laying out and invalidates for filters, layers, limits and forces', () => {
    const data = raw([
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
    ])
    const render = createGraphSnapshot(data)
    const first = render({ colorMode: 'book' })
    const recolored = render({ colorMode: 'status' })
    expect(recolored.edges).toBe(first.edges)
    expect(recolored).toEqual(linkGraphView(data, { colorMode: 'status' }))
    expect(first.notes[0]?.color).not.toBe(recolored.notes[0]?.color)
    const adjusted = { colorMode: 'quiet' as const, forces: { distance: 137 } }
    const moved = render(adjusted)
    expect(moved.edges).toBe(first.edges)
    expect(moved).toEqual(linkGraphView(data, adjusted))
    expect(render({ ...adjusted, colorMode: 'tag' })).toEqual(
      linkGraphView(data, { ...adjusted, colorMode: 'tag' }),
    )
    for (const options of [
      { query: 'title:A' },
      { limit: 2 },
      { focus: 'b', depth: 1 },
      { forces: { distance: 137 } },
      { showTags: true },
    ]) {
      expect(render(options)).toEqual(linkGraphView(data, options))
    }
  })
})

it('keeps visible connections to global focus ahead of unrelated hubs at the display cap', () => {
  const links: [string, string][] = [['focus', 'leaf']]
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) links.push(['hub' + i, 'hub' + j])
  const data = raw(links)
  data.notes.push({ id: 'peer', title: 'Peer' })
  const graph = graphOf(data, {
    retainFocus: 'focus',
    showSemantic: true,
    semanticEdges: [{ source: 'focus', target: 'peer', score: 0.9 }],
    limit: 3,
  })
  expect(graph.notes.map((n) => n.id)).toEqual(['focus', 'leaf', 'peer'])
  expect(graph.edges).toHaveLength(2)
  expect(graph.capped).toBe(true)
})

it('keeps complete inner rings before highly connected outer nodes in a capped local graph', () => {
  const graph = graphOf(
    raw([
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'e'],
      ['d', 'f'],
      ['d', 'g'],
    ]),
    { focus: 'a', depth: 4, limit: 3 },
  )
  expect(graph.notes.map((n) => n.id)).toEqual(['a', 'b', 'c'])
  expect(graph.linkCount).toBe(2)
})
