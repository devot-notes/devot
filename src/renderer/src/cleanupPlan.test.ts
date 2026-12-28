import { it, expect, vi } from 'vitest'
import type { Core } from './core-client'
import type { NoteSummary } from '../../core/storage'
import { titleMatches, previewLinks, runCleanup } from './cleanupPlan'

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
