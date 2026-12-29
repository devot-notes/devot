import { expect, it } from 'vitest'
import {
  bookCounts,
  buildBookTree,
  createBookService,
  createClock,
  createIdGenerator,
  flattenBookTree,
  type BookRecord,
} from '../../src/core'
import { expectWithinBudget } from '../support/budget'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const notebooks = (length: number): BookRecord[] =>
  Array.from({ length }, (_, i) => ({
    id: String(i),
    name: 'Notebook ' + i,
    parentId: i % 2 ? String(i - 1) : null,
    nameHlc: '0001700000000000-0000-mac',
    parentHlc: '0001700000000000-0000-mac',
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    deletedHlc: null,
    aiAccess: false,
    aiAccessHlc: '',
    sortKey: 'a0',
    sortKeyHlc: '',
    icon: null,
    iconColor: null,
    iconHlc: '',
  }))

it('settles 2,000 ordered notebooks and builds sidebar totals for 50,000 notes', async (context) => {
  const records = notebooks(2_000)
  const notes = Array.from({ length: 50_000 }, (_, i) => ({ bookId: String(i % records.length) }))
  const books = createBookService({
    storage: {
      ...tempSqliteAdapter('devot-book-start-'),
      listBooks: async () => records,
      putBooks: async () => {
        throw new Error('Unexpected reordering')
      },
      putBook: async () => {
        throw new Error('Unexpected reordering')
      },
    },
    clock: createClock('mac'),
    newId: createIdGenerator(),
  })
  const times: number[] = []
  for (let i = 0; i < 4; i++) {
    const start = performance.now()
    await books.settleOrder()
    const rows = flattenBookTree(buildBookTree(records))
    const counts = bookCounts(notes, records)
    times.push(performance.now() - start)
    expect(rows).toHaveLength(records.length)
    expect(counts.get('0')).toBe(50)
    expect(counts.get('1')).toBe(25)
  }
  expectWithinBudget(context, times.slice(1).sort((a, b) => a - b)[1]!, 50)
})

it('orders a migration of 5,000 notebooks with one storage call for the writes', async (context) => {
  const records = notebooks(5_001).map((book, i) => ({
    ...book,
    name: 'Old ' + String((i * 1777) % 5_000),
    parentId: null,
    sortKey: i === 5_000 ? 'a0' : '',
  }))
  let writes = 0
  const books = createBookService({
    storage: {
      ...tempSqliteAdapter('devot-book-migrate-'),
      listBooks: async () => records,
      putBook: async () => {
        writes++
      },
      putBooks: async () => {
        writes++
      },
    },
    clock: createClock('mac'),
    newId: createIdGenerator(),
  })
  const times: number[] = []
  for (let i = 0; i < 4; i++) {
    writes = 0
    const start = performance.now()
    await books.settleOrder()
    times.push(performance.now() - start)
  }
  expectWithinBudget(context, times.slice(1).sort((a, b) => a - b)[1]!, 100)
  expect(writes).toBe(1)
})
