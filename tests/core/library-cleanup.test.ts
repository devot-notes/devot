import { expect, it } from 'vitest'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'
import {
  mergeMembership,
  scanLinks,
  matchingBodies,
  changeMembership,
} from '../../src/core/libraryCleanup'

it('does not infer orphans from truncated links and only returns selected sources', async () => {
  const read = async () => ({
    notes: [],
    links: [['b', 'a']] as [string, string][],
    unresolved: [
      ['c', 'missing'],
      ['d', 'missing'],
    ] as [string, string][],
  })
  expect(await scanLinks({ listLinkGraph: read }, ['a', 'c', 'e'])).toEqual({
    isolated: ['e'],
    missing: [['c', 'missing']],
    partial: false,
  })
  expect(
    (
      await scanLinks({ listLinkGraph: async () => ({ ...(await read()), linksCapped: true }) }, [
        'a',
        'e',
      ])
    ).isolated,
  ).toEqual([])
})

it('matches exact nonblank bodies across pages without loading the whole library', async () => {
  const ids = Array.from({ length: 45 }, (_, i) => String(i))
  const calls: number[] = []
  const results = await matchingBodies(
    {
      getBodies: async (page) => {
        calls.push(page.length)
        return page.map((id) => ({
          id,
          title: id,
          bodyMd: id === '0' || id === '44' ? 'shared' : '  ',
        }))
      },
    },
    ids,
  )
  expect(results).toEqual([['0', '44']])
  expect(Math.max(...calls)).toBeLessThan(ids.length)
})

it('guards tag edits by note revision, tag identity and membership clock, including undo', async () => {
  const storage = tempSqliteAdapter('devot-organize-')
  const { notes, tags, clock } = coreServices(storage)
  const id = await notes.create('Note')
  const tagId = await tags.ensure('Review')
  const tag = (await tags.list())[0]!
  const [row] = await storage.getSummaries([id])
  const change = {
    id,
    bodyVersion: row!.bodyVersion,
    bookId: row!.bookId,
    tagId,
    nameHlc: tag.nameHlc,
    present: true,
  }
  const write = (patch: Partial<typeof change> & { expected?: string } = {}) =>
    changeMembership({ storage, clock }, { ...change, ...patch })
  await expect(write({ bodyVersion: -1 })).rejects.toThrow('E_BATCH_INVALID')
  const expected = await write()
  await write({ present: false, expected })
  expect((await storage.getNoteTag(id, tagId))?.present).toBe(false)
  await tags.putOnNote(id, tagId)
  await expect(write({ present: false, expected })).rejects.toThrow('E_BATCH_INVALID')
  await tags.rename(tagId, 'Later')
  await expect(write({ present: false })).rejects.toThrow('E_BATCH_INVALID')
  expect((await storage.getNoteTag(id, tagId))?.present).toBe(true)
})

it('stops body reads when a user closes the review', async () => {
  let reads = 0
  await matchingBodies(
    {
      getBodies: async () => {
        reads++
        return []
      },
    },
    Array.from({ length: 1000 }, (_, i) => String(i)),
    () => reads === 1,
  )
  expect(reads).toBe(1)
})

it('stops indexed reads on close and does not share out-of-scope sources', async () => {
  let reads = 0
  const result = await scanLinks(
    {
      listLinkGraph: async () => {
        reads++
        return { notes: [], links: [], unresolved: [['outside', 'missing']] }
      },
    },
    Array.from({ length: 4500 }, (_, i) => String(i)),
    () => reads === 1,
  )
  expect(reads).toBe(1)
  expect(result.missing).toEqual([])
})

async function mergeCase(withTarget = false) {
  const storage = tempSqliteAdapter('devot-tag-merge-')
  const { notes, tags, clock } = coreServices(storage)
  const id = await notes.create('Example')
  const from = await tags.addToNote(id, 'Old')
  const to = await tags.ensure('New')
  if (withTarget) await tags.putOnNote(id, to)
  const all = await tags.list()
  const [row] = await storage.getSummaries([id])
  const edit = {
    id,
    bookId: row!.bookId,
    bodyVersion: row!.bodyVersion,
    from: all.find((t) => t.id === from)!,
    to: all.find((t) => t.id === to)!,
    withTarget,
  }
  const run = (undo?: import('../../src/core/libraryCleanup').MergeReceipt) =>
    mergeMembership({ storage, clock }, edit, undo)
  const read = async () => (await storage.getSummaries([id]))[0]!.tagIds.sort()
  return { id, storage, tags, read, from, to, run }
}

it.each([true, false])(
  'moves only the reviewed tag and undoes while preserving prior target membership (%s)',
  async (withTarget) => {
    const { storage, tags, read, id, from, to, run } = await mergeCase(withTarget)
    const before = await read()
    const previous = await storage.getNoteTag(id, to)
    const receipt = await run()
    expect(await read()).toEqual([to])
    expect((await tags.list()).map((t) => t.id)).toContain(from)
    const after = await storage.getNoteTag(id, to)
    expect(after?.present).toBe(true)
    expect(after?.hlc === previous?.hlc).toBe(withTarget)
    await run(receipt)
    expect(await read()).toEqual(before)
  },
)
it('reports a partial addition and undoes it without losing the source on failure', async () => {
  const { storage, read, from, to, run } = await mergeCase()
  const put = storage.putNoteTag.bind(storage)
  storage.putNoteTag = async (row) => {
    if (row.tagId === from) throw new Error('E_STORAGE')
    return put(row)
  }
  const receipt = await run()
  expect(receipt.partial).toBe(true)
  expect(await read()).toEqual([from, to].sort())
  await run(receipt)
  expect(await read()).toEqual([from])
})
it('does not remove a target edited after a merge', async () => {
  const { tags, id, to, run, read } = await mergeCase()
  const receipt = await run()
  await tags.putOnNote(id, to)
  await expect(run(receipt)).rejects.toThrow('E_BATCH_INVALID')
  expect(await read()).toEqual([to])
})
