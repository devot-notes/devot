import { expect, it } from 'vitest'
import { deskNotes, duplicates, captureParts } from './model'

it('separates unfiled notes, current notebooks and rediscovery order', () => {
  const notes = [null, 'a', 'b'].map((bookId, i) => ({ id: String(i), bookId, updatedAt: i }))
  expect(deskNotes(notes, undefined, 'inbox')).toEqual([notes[0]])
  expect(deskNotes(notes, ['a'], 'recent')).toEqual([notes[1]])
  expect(deskNotes(notes, undefined, 'recent')).toEqual(notes.toReversed())
  expect(deskNotes(notes, undefined, 'revisit')).toEqual(notes)
})
it('only reads equal sizes, grouping by actual content in stable order', async () => {
  const read: string[] = []
  const groups = await duplicates(
    [1, 3, 3, 3, 3].map((size, i) => ({ id: String(i), size })),
    async (id) => {
      read.push(id)
      return id === '3' ? 'other' : 'same'
    },
    () => false,
  )
  expect(read).toEqual(['1', '2', '3', '4'])
  expect(groups).toEqual(['1', '2', '4'])
})
it('stops content reads on close', async () => {
  const reads: string[] = []
  await duplicates(
    ['a', 'b', 'c'].map((id) => ({ id, size: 1 })),
    async (id) => {
      reads.push(id)
      return id
    },
    () => reads.length > 0,
  )
  expect(reads).toEqual(['a'])
})

it('keeps pasted long lines and Markdown whitespace intact', () => {
  const long = 'a'.repeat(1001)
  expect(captureParts(long)).toEqual(['', long])
  expect(captureParts('Title\n    code  \n')).toEqual(['Title', '    code  \n'])
})
