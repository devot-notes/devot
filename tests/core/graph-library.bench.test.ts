import { expect, it } from 'vitest'
import { MAX_GRAPH_LINKS, TEMPLATES_BOOK_ID, noteLink, type GraphView } from '../../src/core'
import { expectWithinBudget } from '../support/budget'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

it(
  'opens a small neighborhood and a selective search behind 50,000 notes and 100,000 links',
  { timeout: 20_000 },
  async (context) => {
    const storage = tempSqliteAdapter('devot-graph-scale-')
    storage.db.pragma('synchronous = OFF')
    const { notes } = coreServices(storage)
    const a = await notes.create('Alpha')
    const b = await notes.create('Beta')
    const c = await notes.create('Gamma')
    await notes.setBody(a, 'quartz ' + noteLink('Beta', b))
    await notes.setBody(b, 'quartz ' + noteLink('Gamma', c))
    // A more recent ring in front of all three notes in both graph indexes.
    storage.db.exec(`
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i < 50000)
      INSERT INTO notes(id,title,title_hlc,ydoc,created_at,updated_at)
      SELECT printf('00000001-0000-7000-8000-%012d',i), 'Other', '', x'', i, 4102444800000 FROM n;
    INSERT INTO links(source_id,target_id)
      SELECT id, printf('00000001-0000-7000-8000-%012d',created_at%50000 + 1)
      FROM notes WHERE title='Other'
      UNION ALL
      SELECT id, printf('00000001-0000-7000-8000-%012d',(created_at + 1)%50000 + 1)
      FROM notes WHERE title='Other';
  `)
    const raw = await storage.listLinkGraph(TEMPLATES_BOOK_ID, MAX_GRAPH_LINKS)
    expect(raw.notesCapped && raw.linksCapped).toBe(true)
    expect(raw.notes.some((n) => n.id === a)).toBe(false)
    const median = async (load: () => Promise<GraphView>, expected: string[]) => {
      const times: number[] = []
      for (let i = 0; i < 6; i++) {
        const start = performance.now()
        const graph = await load()
        const elapsed = performance.now() - start
        if (i > 0) times.push(elapsed)
        expect(graph.notes.map((n) => n.id)).toEqual(expected)
        expect(graph.linkCount).toBe(expected.length - 1)
        expect(graph.capped).toBe(false)
      }
      return times.sort((x, y) => x - y)[2]!
    }
    expectWithinBudget(context, await median(() => notes.linkGraph(a), [a, b, c].sort()), 50)
    expectWithinBudget(
      context,
      await median(() => notes.linkGraph({ query: 'body:quartz' }), [a, b].sort()),
      100,
    )
  },
)
