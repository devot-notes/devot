import { expect, it, vi } from 'vitest'
import {
  MAX_GRAPH_LINKS,
  MAX_GRAPH_NOTES,
  TEMPLATES_BOOK_ID,
  noteLink,
  type GraphView,
  type SemanticGraphEdge,
} from '../../src/core'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

function library() {
  const base = tempSqliteAdapter('devot-graph-window-')
  base.db.pragma('synchronous = OFF')
  const listLinkGraph = vi.fn<typeof base.listLinkGraph>(base.listLinkGraph)
  const searchGraphNoteIds = vi.fn<NonNullable<typeof base.searchGraphNoteIds>>(
    base.searchGraphNoteIds!,
  )
  const semanticGraphEdges = vi.fn<() => Promise<SemanticGraphEdge[]>>(async () => [])
  const storage = { ...base, listLinkGraph, searchGraphNoteIds, semanticGraphEdges }
  return { ...coreServices(storage), storage }
}

// More recent than service-created notes, earlier in link index order. The first N
// unrelated edges must not spend a local graph's budget.
function crowd({ db }: ReturnType<typeof library>['storage'], size = MAX_GRAPH_LINKS + 1) {
  db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < ?)
    INSERT INTO notes(id,title,title_hlc,ydoc,created_at,updated_at)
    SELECT printf('00000001-0000-7000-8000-%012d', i), 'Filler', '', x'', 1, 4102444800000 FROM n`).run(
    size,
  )
  db.exec(`INSERT INTO links(source_id, target_id)
    SELECT id, '00000001-0000-7000-8000-999999999999' FROM notes WHERE title = 'Filler'`)
}

const ids = (graph: GraphView) => graph.notes.map((n) => n.id).sort()

it('filters by workspace, text, tags, properties and links before either graph read cap', async () => {
  const { notes, books, tags, storage, newId } = library()
  const book = await books.create('Archive', null)
  const a = await notes.create('Alpha', book)
  const b = await notes.create('Beta', book)
  const lone = await notes.create('Lone', book)
  const outside = await notes.create('Outside')
  const missing = newId()
  await notes.setBody(
    a,
    '---\nphase: active\n---\nquartz ' + noteLink('B', b) + ' ' + noteLink('lost', missing),
  )
  await notes.setBody(outside, 'quartz ' + noteLink('B', b))
  const tag = await tags.addToNote(b, 'Topic')
  crowd(storage)
  const workspaceBookIds = [book]
  const options = {
    workspaceBookIds,
    query: 'body:quartz OR tag:Topic',
    showTags: true,
    showUnresolved: true,
  }
  const found = await notes.linkGraph(options)
  expect(ids(found)).toEqual([a, b, 'tag:' + tag, 'unresolved:' + missing].sort())
  expect(found.capped).toBe(false)
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(1)
  expect(storage.listLinkGraph.mock.calls[0]![2]?.ids).toHaveLength(2)
  storage.searchGraphNoteIds.mockClear()
  storage.listLinkGraph.mockClear()
  await notes.linkGraph({ ...options, colorMode: 'status', reuseSnapshot: true })
  expect(storage.searchGraphNoteIds).not.toHaveBeenCalled()
  expect(storage.listLinkGraph).not.toHaveBeenCalled()
  expect(ids(await notes.linkGraph({ workspaceBookIds }))).toEqual([a, b, lone].sort())
  expect(ids(await notes.linkGraph({ query: 'tag:Topic', showOrphans: false }))).toEqual([b])
  expect(ids(await notes.linkGraph({ query: 'property:phase=active', workspaceBookIds }))).toEqual([
    a,
  ])
  expect(ids(await notes.linkGraph({ query: 'link:' + b, workspaceBookIds }))).toEqual([a])
  expect(ids(await notes.linkGraph({ query: 'title:Lone' }))).toEqual([lone])
  expect(ids(await notes.linkGraph({ workspaceBookIds: [TEMPLATES_BOOK_ID] }))).toEqual([])
  expect(ids(await notes.linkGraph({ workspaceBookIds: [] }))).toEqual([])
  expect(ids(await notes.linkGraph({ query: 'title:Lone', retainFocus: outside }))).toEqual([lone])
  expect(ids(await notes.linkGraph({ workspaceBookIds, focus: outside }))).toEqual([])
  expect(ids(await notes.linkGraph({ workspaceBookIds, retainFocus: outside }))).toEqual(
    [a, b, lone].sort(),
  )
})

it('probes one extra match and reports only real truncation', async () => {
  const { notes, storage } = library()
  crowd(storage, MAX_GRAPH_NOTES)
  const options = { query: 'title:Filler', limit: 3 }
  expect((await notes.linkGraph({ query: options.query })).capped).toBe(false)
  await notes.create('Filler')
  const view = await notes.linkGraph({ query: options.query })
  expect(view.capped).toBe(true)
  expect(view.notes).toHaveLength(MAX_GRAPH_NOTES)
  expect(storage.listLinkGraph.mock.calls.at(-1)![2]!.ids).toHaveLength(MAX_GRAPH_NOTES)
  expect((await notes.linkGraph(options)).notes).toHaveLength(3)
})

it('pages the ordinary search when no graph-specific ID search is available', async () => {
  const { storage } = library()
  crowd(storage, 205)
  const fallback = {
    ...storage,
    searchNotes: vi.fn<typeof storage.searchNotes>(storage.searchNotes),
  }
  const { searchGraphNoteIds: _unused, ...adapter } = fallback
  const { notes } = coreServices(adapter)
  const view = await notes.linkGraph({ query: 'title:Filler' })
  expect(view.notes).toHaveLength(205)
  expect(view.capped).toBe(false)
  expect(adapter.searchNotes.mock.calls.map(([, , offset]) => offset)).toEqual([0, 200])
})

it('never reuses a late snapshot in place of a newer graph read', async () => {
  const { storage, notes } = library()
  const a = await notes.create('Alpha')
  const initial = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS)
  let finish!: (data: typeof initial) => void
  const stalled = new Promise<typeof initial>((resolve) => {
    finish = resolve
  })
  let signal!: () => void
  const started = new Promise<void>((resolve) => {
    signal = resolve
  })
  storage.listLinkGraph.mockImplementationOnce(async () => {
    signal()
    return stalled
  })
  const prior = notes.linkGraph()
  await started
  const b = await notes.create('Beta')
  await notes.linkGraph()
  finish(initial)
  await prior
  expect(ids(await notes.linkGraph({ reuseSnapshot: true, colorMode: 'quiet' }))).toEqual(
    [a, b].sort(),
  )
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(3)
})

it('expands old focus neighborhoods in the requested direction without reading an overview', async () => {
  const { storage, notes, newId, tags } = library()
  const center = await notes.create('Center')
  const a = await notes.create('A')
  const b = await notes.create('B')
  const c = await notes.create('C')
  const d = await notes.create('D')
  const peer = await notes.create('Peer')
  const tag = await tags.addToNote(center, 'Topic')
  const missing = newId()
  await notes.setBody(center, noteLink('A', a) + ' ' + noteLink('C', c))
  await notes.setBody(
    a,
    noteLink('C', c) + ' ' + noteLink('B', b) + ' ' + noteLink('Missing', missing),
  )
  await notes.setBody(d, noteLink('Center', center))
  crowd(storage)
  storage.semanticGraphEdges.mockResolvedValue([{ source: center, target: peer, score: 0.9 }])
  const local = await notes.linkGraph({
    focus: center,
    depth: 1,
    showTags: true,
    showUnresolved: true,
    showSemantic: true,
  })
  expect(ids(local)).toEqual([a, c, d, center, peer, 'tag:' + tag, 'unresolved:' + missing].sort())
  expect(local.linkCount).toBe(4)
  expect(local.semanticCount).toBe(1)
  expect(local.capped).toBe(false)
  expect(storage.listLinkGraph.mock.calls.every(([, , window]) => !!window)).toBe(true)
  expect(storage.listLinkGraph.mock.calls.length).toBeLessThanOrEqual(2)
  const forward = {
    focus: center,
    depth: 2,
    incoming: false,
    neighborLinks: false,
    reuseSnapshot: true,
  }
  const outgoing = await notes.linkGraph(forward)
  expect(ids(outgoing)).toEqual([a, b, c, center].sort())
  expect(outgoing.linkCount).toBe(3)
  storage.listLinkGraph.mockClear()
  await notes.linkGraph({ ...forward, colorMode: 'quiet' })
  expect(storage.listLinkGraph).not.toHaveBeenCalled()
  expect(ids(await notes.linkGraph({ ...forward, depth: 1 }))).toEqual([a, c, center].sort())
  expect(ids(await notes.linkGraph({ ...forward, outgoing: false, incoming: true }))).toEqual(
    [d, center].sort(),
  )
  expect(ids(await notes.linkGraph({ ...forward, outgoing: false }))).toEqual([center])
  expect(ids(await notes.linkGraph(center))).toEqual([a, b, c, d, center].sort())
})

it('keeps an old global focus with its live metadata, explicit and semantic connections', async () => {
  const { storage, notes, books, tags } = library()
  const book = await books.create('Archive', null)
  const focus = await notes.create('Archive', book)
  const target = await notes.create('Target')
  const peer = await notes.create('Related')
  const tag = await tags.addToNote(focus, 'Topic')
  await notes.setBody(focus, noteLink('Target', target))
  crowd(storage)
  storage.semanticGraphEdges.mockResolvedValue([{ source: focus, target: peer, score: 0.8 }])
  const overview = await notes.linkGraph({ retainFocus: focus, limit: 5, showSemantic: true })
  expect(ids(overview)).toEqual(expect.arrayContaining([focus, target, peer]))
  expect(overview.notes.find((n) => n.id === focus)).toMatchObject({ bookId: book, tagIds: [tag] })
  expect(overview.capped).toBe(true)
  expect(overview.linkCount).toBe(1)
  expect(overview.semanticCount).toBe(1)
})

it('never synthesizes deleted, missing or template notes as live focus nodes', async () => {
  const { notes, newId } = library()
  const gone = await notes.create('Gone')
  const template = await notes.create('Template', TEMPLATES_BOOK_ID)
  await notes.trash(gone)
  for (const id of [gone, template, newId()]) {
    expect(ids(await notes.linkGraph(id))).toEqual([])
    expect(ids(await notes.linkGraph({ retainFocus: id }))).toEqual([])
  }
})

it('bounds a very wide first ring and never expands the omitted nodes', async () => {
  const { notes, storage } = library()
  const focus = await notes.create('Hub')
  crowd(storage, MAX_GRAPH_NOTES + 1)
  storage.db.prepare('UPDATE links SET target_id = ?').run(focus)
  const local = await notes.linkGraph({ focus, depth: 5, limit: 5 })
  expect(local.notes).toHaveLength(5)
  expect(local.capped).toBe(true)
  expect(local.linkCount).toBe(4)
  expect(storage.listLinkGraph.mock.calls.map(([, , window]) => window?.ids.length)).toEqual([
    1,
    MAX_GRAPH_NOTES,
  ])
})

it('does not broaden an empty workspace to request semantic edges', async () => {
  const { notes, storage } = library()
  const focus = await notes.create('Hub')
  for (const workspaceBookIds of [[], [TEMPLATES_BOOK_ID]]) {
    expect(ids(await notes.linkGraph({ focus, workspaceBookIds, showSemantic: true }))).toEqual([])
    expect(ids(await notes.linkGraph({ workspaceBookIds, showSemantic: true }))).toEqual([])
  }
  expect(storage.listLinkGraph).not.toHaveBeenCalled()
  expect(storage.semanticGraphEdges).not.toHaveBeenCalled()
})

it('reuses complete data for visibility changes and refreshes when a scoped view needs external degrees', async () => {
  const { notes, storage } = library()
  const a = await notes.create('Alpha')
  const b = await notes.create('Beta')
  await notes.setBody(a, noteLink('Beta', b))
  await notes.linkGraph()
  await notes.linkGraph({
    showOrphans: false,
    showUnresolved: true,
    showTags: true,
    reuseSnapshot: true,
  })
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(1)
  await notes.linkGraph({ query: 'title:Alpha', reuseSnapshot: true })
  const visible = await notes.linkGraph({
    query: 'title:Alpha',
    showOrphans: false,
    reuseSnapshot: true,
  })
  expect(ids(visible)).toEqual([a])
  expect(storage.listLinkGraph.mock.calls.map(([, , selection]) => selection?.direction)).toEqual([
    undefined,
    'inside',
    'both',
  ])
})

it('does not evict a valid scoped result to retain an unrelated workspace focus', async () => {
  const { storage, notes, books } = library()
  const book = await books.create('Many', null)
  const outside = await notes.create('Elsewhere')
  crowd(storage, MAX_GRAPH_NOTES + 1)
  storage.db.prepare("UPDATE notes SET book_id = ? WHERE title = 'Filler'").run(book)
  const view = await notes.linkGraph({ workspaceBookIds: [book], retainFocus: outside })
  expect(view.notes).toHaveLength(MAX_GRAPH_NOTES)
  expect(view.notes.every((n) => n.bookId === book)).toBe(true)
  expect(storage.listLinkGraph.mock.calls.at(-1)![2]!.ids).not.toContain(outside)
})

it('includes old in-workspace neighbors of a retained focus ahead of unrelated recent notes', async () => {
  const { storage, notes, books } = library()
  const book = await books.create('Many', null)
  const focus = await notes.create('Older', book)
  const peer = await notes.create('Peer', book)
  const outside = await notes.create('Outside')
  await notes.setBody(focus, noteLink('Peer', peer) + ' ' + noteLink('Outside', outside))
  crowd(storage, MAX_GRAPH_NOTES + 1)
  storage.db.prepare("UPDATE notes SET book_id = ? WHERE title = 'Filler'").run(book)
  const view = await notes.linkGraph({ workspaceBookIds: [book], retainFocus: focus })
  expect(view.notes).toHaveLength(MAX_GRAPH_NOTES)
  expect(view.notes.find((n) => n.id === focus)?.links).toBe(1)
  expect(ids(view)).toContain(peer)
  expect(ids(view)).not.toContain(outside)
})

it('keeps one snapshot per visible surface and releases only the closing owner', async () => {
  const { notes, storage } = library()
  const a = await notes.create('Alpha')
  const options = { snapshotOwner: 1 }
  const second = { snapshotOwner: 2 }
  await notes.linkGraph(options)
  await notes.linkGraph(second)
  await notes.linkGraph({ ...options, colorMode: 'status', reuseSnapshot: true })
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(2)
  notes.releaseGraphSnapshot(1)
  const b = await notes.create('Beta')
  const held = await notes.linkGraph({ ...second, colorMode: 'quiet', reuseSnapshot: true })
  expect(ids(held)).toEqual([a])
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(2)
  const fresh = await notes.linkGraph({ ...options, reuseSnapshot: true })
  expect(ids(fresh)).toEqual([a, b].sort())
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(3)
  notes.releaseGraphSnapshot(1)
  notes.releaseGraphSnapshot(2)
})

it('never revives a released snapshot when a pending read finishes after close', async () => {
  const { notes, storage } = library()
  const a = await notes.create('Alpha')
  const old = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS)
  let finish!: (raw: typeof old) => void
  let signal!: () => void
  const started = new Promise<void>((resolve) => {
    signal = resolve
  })
  storage.listLinkGraph.mockImplementationOnce(
    () =>
      new Promise<typeof old>((resolve) => {
        finish = resolve
        signal()
      }),
  )
  const prior = notes.linkGraph({ snapshotOwner: 3 })
  await started
  notes.releaseGraphSnapshot(3)
  const b = await notes.create('Beta')
  finish(old)
  await prior
  const next = await notes.linkGraph({ snapshotOwner: 3, reuseSnapshot: true })
  expect(ids(next)).toEqual([a, b].sort())
  expect(storage.listLinkGraph).toHaveBeenCalledTimes(3)
  notes.releaseGraphSnapshot(3)
})
