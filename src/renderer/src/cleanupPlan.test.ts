import { it, expect, vi } from 'vitest'
import type { Core } from './core-client'
import type { NoteSummary } from '../../core/storage'
import { previewMerge, titleMatches, previewLinks, runCleanup } from './cleanupPlan'

const note = (id: string, title: string) =>
  ({ id, title, bookId: 'book', bodyVersion: 4 }) as NoteSummary
it('groups same titles without conflating all untitled notes', () => {
  expect(
    titleMatches([note('a', ' One '), note('b', ''), note('c', 'ONE'), note('d', '  ')]),
  ).toEqual([['a', 'c']])
})
it('previews one editable link per selected source and refuses a changed destination', async () => {
  const from = note('s', 'Source')
  const dest = note('d', 'New')
  const repairGraphLink = vi.fn<() => void>()
  const core = {
    missingLinkSource: async (noteId: string, targetId: string) => ({
      noteId,
      targetId,
      bodyVersion: 4,
      bookId: 'book',
    }),
    noteSummaries: async () => [{ ...dest, title: 'Moved' }],
    repairGraphLink,
  } as unknown as Core
  const edits = await previewLinks(
    core,
    [
      { note: from, target: 'missing' },
      { note: from, target: 'other' },
      { note: dest, target: 'missing' },
    ],
    dest,
    ['book'],
  )
  expect(edits).toHaveLength(1)
  expect(await runCleanup(core, edits, ['book'])).toMatchObject({ changed: [], failed: ['s'] })
  expect(repairGraphLink).not.toHaveBeenCalled()
})
it('only undoes successful edits and forwards their clock', async () => {
  const cleanupTag = vi.fn<(value: { id: string }) => Promise<string>>(
    async ({ id }: { id: string }) => {
      if (id === 'b') throw new Error()
      return 'stamp'
    },
  )
  const core = { cleanupTag } as unknown as Core
  const edits = ['a', 'b'].map((id) => ({
    note: note(id, id),
    membership: {
      id,
      bookId: 'book',
      bodyVersion: 4,
      tagId: 'tag',
      nameHlc: 'name',
      present: true,
    },
  }))
  const result = await runCleanup(core, edits, ['book'])
  expect(result.failed).toEqual(['b'])
  expect(result.changed).toHaveLength(1)
  await runCleanup(core, result.changed, ['book'], true)
  expect(cleanupTag).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'a', present: false, expected: 'stamp' }),
  )
})
it('migrates only scoped notes that carry the source, across pages', async () => {
  const rows = Array.from({ length: 85 }, (_, i) => ({
    ...note(String(i), 'Title'),
    tagIds: i === 1 ? [] : ['a'],
    bookId: i === 0 ? 'other' : 'book',
  }))
  const edits = previewMerge(rows, { id: 'a', nameHlc: 'a' }, { id: 'b', nameHlc: 'b' }, ['book'])
  expect(edits).toHaveLength(83)
  const cleanupMerge = vi.fn<() => Promise<{ source: string; target: string; partial: boolean }>>(
    async () => ({ source: 's', target: 't', partial: false }),
  )
  const core = { cleanupMerge } as unknown as Core
  const changes = await runCleanup(core, edits, ['book'])
  expect(changes.changed).toHaveLength(83)
  expect(cleanupMerge).toHaveBeenCalledTimes(83)
  expect(previewMerge(rows, { id: 'a', nameHlc: 'a' }, { id: 'a', nameHlc: 'a' })).toEqual([])
})

it('stops between notes and keeps the completed part available for undo', async () => {
  const cleanupMerge = vi.fn<() => Promise<{ source: string; target: string; partial: boolean }>>(
    async () => ({ source: 's', target: 't', partial: false }),
  )
  const core = { cleanupMerge } as unknown as Core
  const edits = previewMerge(
    ['1', '2', '3'].map((id) => ({ ...note(id, id), tagIds: ['s'] })),
    { id: 's', nameHlc: 'a' },
    { id: 'd', nameHlc: 'b' },
  )
  const result = await runCleanup(core, edits, undefined, false, (count) => count < 1)
  expect(result.failed).toEqual(['2', '3'])
  expect(result.changed).toHaveLength(1)
  expect(cleanupMerge).toHaveBeenCalledOnce()
  await runCleanup(core, result.changed, undefined, true)
  expect(cleanupMerge).toHaveBeenCalledTimes(2)
})
