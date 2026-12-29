import { expect, it } from 'vitest'
import { taskDay } from '../../src/core/taskSchedule'
import { SEARCH_LIMIT } from '../../src/core/search'
import { taskLocation } from '../../src/core/taskSearch'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

function setup() {
  const storage = tempSqliteAdapter('devot-task-rows-')
  return { storage, ...coreServices(storage) }
}

it('lists individual checkboxes in source order scoped to the workspace and current state', async () => {
  const { notes, books } = setup()
  const parent = await books.create('Work', null)
  const child = await books.create('Today', parent)
  const id = await notes.create('Shipping', child)
  const body = '🚢\n- [ ] Review\n- [x] Done\n- [ ] Review\n~~~\n- [ ] code\n~~~'
  await notes.setBody(id, body)
  const outside = await notes.create('Elsewhere')
  await notes.setBody(outside, '- [ ] Hidden')
  const scope = { bookId: parent, filter: null }
  const open = await notes.taskRows('todo', scope)
  expect(open.capped).toBe(false)
  expect(open.rows).toMatchObject([
    { noteId: id, title: 'Shipping', at: 6, checked: false, text: 'Review' },
    { noteId: id, at: body.lastIndexOf('[ ] Review') + 1, checked: false, text: 'Review' },
  ])
  expect(taskLocation(open.rows[1]!, body)).toBe(4)
  expect(taskLocation(open.rows[1]!, body.replace('🚢', 'XXY'))).toBeUndefined()
  expect(taskLocation(open.rows[0]!, body.replace('Review', 'Changed'))).toBeUndefined()
  expect((await notes.taskRows('done', scope)).rows).toMatchObject([
    { noteId: id, text: 'Done', checked: true },
  ])
  expect((await notes.taskRows('task')).rows).toHaveLength(4)
  await notes.setBody(id, body.replaceAll('[ ]', '[x]'))
  expect((await notes.taskRows('todo', scope)).rows).toEqual([])
  await notes.trash(id)
  expect((await notes.taskRows('task', scope)).rows).toEqual([])
})

it('limits task rows rather than notes and clips labels at a Unicode boundary', async () => {
  const { notes } = setup()
  const id = await notes.create('Many')
  await notes.setBody(id, '- [ ] ' + '🚢'.repeat(180) + '\n' + '- [ ] item\n'.repeat(SEARCH_LIMIT))
  const page = await notes.taskRows('todo')
  expect(page.capped).toBe(true)
  expect(page.rows).toHaveLength(SEARCH_LIMIT)
  expect(page.rows[0]!.text).toBe('🚢'.repeat(160))
  expect(new Set(page.rows.map((r) => r.at)).size).toBe(SEARCH_LIMIT)
})

it('drops rows when a writer moves the source after the query', async () => {
  const { notes, storage, books } = setup()
  const book = await books.create('Work', null)
  const id = await notes.create('A', book)
  await notes.setBody(id, '- [ ] Work')
  await notes.flush()
  const read = storage.getTaskRows.bind(storage)
  storage.getTaskRows = async (...args) => {
    const rows = await read(...args)
    await notes.setBook(id, null)
    await notes.flush()
    return rows
  }
  expect((await notes.taskRows('todo', { bookId: book, filter: null })).rows).toEqual([])
})

it('matches task lines before applying the page limit and keeps offsets for long and repeated labels', async () => {
  const { notes } = setup()
  const id = await notes.create('Weekly')
  const body =
    '- [ ] skip\n'.repeat(SEARCH_LIMIT + 1) +
    '- [x] find here\n- [ ] ' +
    'x'.repeat(170) +
    'FiNd Here\n- [ ] find here'
  await notes.setBody(id, body)
  const found = await notes.taskRows('todo', undefined, '  find here  ')
  expect(found.capped).toBe(false)
  expect(found.rows).toHaveLength(2)
  expect(found.rows[0]?.text).toBe('x'.repeat(160))
  expect(found.rows[0]?.excerpt).toBe('…' + 'x'.repeat(10) + 'FiNd Here')
  expect(taskLocation(found.rows[0]!, body)).toBe(SEARCH_LIMIT + 3)
  expect(found.rows[1]?.excerpt).toBeUndefined()
  expect(taskLocation(found.rows[1]!, body)).toBe(SEARCH_LIMIT + 4)
  expect((await notes.taskRows('done', undefined, 'find')).rows).toHaveLength(1)
  expect((await notes.taskRows('task', undefined, 'find')).rows).toHaveLength(3)
  expect((await notes.taskRows('task', undefined, 'task:find')).rows).toEqual([])
  expect((await notes.taskRows('todo', undefined, ' ')).capped).toBe(true)
})

it('updates only the live matching checkbox and rejects stale versions and moved sources', async () => {
  const { notes, books } = setup()
  const book = await books.create('A', null)
  const id = await notes.create('Weekly', book)
  const body = '🚢\n- [ ] Review\n  - [ ] Review  \n'
  await notes.setBody(id, body)
  const target = (await notes.taskRows('todo')).rows[1]!
  expect((await notes.editTask(target, 'toggle')).byteLength).toBeGreaterThan(0)
  expect((await notes.read(id)).bodyMd).toBe(body.replace('  - [ ]', '  - [x]'))
  await expect(notes.editTask(target, 'toggle')).rejects.toThrow('E_TASK_CHANGED')
  const checked = (await notes.taskRows('done')).rows[0]!
  await notes.editTask(checked, 'toggle')
  expect((await notes.read(id)).bodyMd).toBe(body)
  await notes.flush()
  await expect(notes.editTask(target, 'toggle')).rejects.toThrow('E_TASK_CHANGED')
  const current = (await notes.taskRows('todo')).rows[0]!
  await notes.setBook(id, null)
  await expect(notes.editTask(current, 'toggle')).rejects.toThrow('E_TASK_CHANGED')
})

it('filters by schedule before the row cap and rolls monthly tasks across a leap year', async () => {
  const { notes } = setup()
  const id = await notes.create('Ship')
  const body = '- [ ] Other\n'.repeat(SEARCH_LIMIT + 2) + '- [ ]  Révision   \n'
  await notes.setBody(id, body)
  const row = (await notes.taskRows('todo', undefined, 'Révision')).rows[0]!
  await notes.editTask(row, { due: '2024-01-31', repeat: 'monthly', remind: '08:30' })
  const next = (await notes.taskRows('todo', undefined, 'Révision', 'overdue')).rows[0]!
  expect(next.text).toBe('@due(2024-01-31) @repeat(monthly) @remind(08:30) Révision')
  await notes.editTask(next, 'toggle')
  const scheduled = (await notes.taskRows('todo', undefined, undefined, 'scheduled')).rows[0]!
  expect(scheduled.text).toContain('@due(2024-02-29)')
  await notes.editTask(scheduled, {})
  expect((await notes.read(id)).bodyMd).toBe(body)
})

it('keeps daily queries indexed and finds the overdue line beyond a full page of future dates', async () => {
  const { notes, storage, books } = setup()
  const book = await books.create('Work', null)
  const scope = { bookId: book, filter: null }
  const id = await notes.create('Dates', book)
  const today = taskDay()
  await notes.setBody(
    id,
    '- [ ] @due(9999-01-01) Later\n'.repeat(SEARCH_LIMIT + 1) +
      '- [ ] @due(2001-01-01) Late\n- [ ] @due(' +
      today +
      ') @remind(09:30) Now',
  )
  await notes.setBody(await notes.create('Out'), '- [ ] @due(' + today + ') @remind(09:30) Outside')
  await notes.flush()
  const bodies = storage.getBodies.bind(storage)
  let reads = 0
  storage.getBodies = async (ids) => {
    reads++
    return bodies(ids)
  }
  expect((await notes.taskRows('todo', scope, undefined, 'today')).rows).toHaveLength(1)
  expect((await notes.taskRows('todo', scope, undefined, 'reminders')).rows).toHaveLength(1)
  expect(reads).toBe(0)
  expect((await notes.taskRows('todo', scope, undefined, 'overdue')).rows).toMatchObject([
    { noteId: id, text: '@due(2001-01-01) Late' },
  ])
})

it('rejects a pending change even if a duplicate label still matches at the old offset', async () => {
  const { notes } = setup()
  const id = await notes.create('Ready')
  await notes.setBody(id, '- [ ] One')
  const row = (await notes.taskRows('todo')).rows[0]!
  await notes.setBody(id, '- [ ] One\n- [ ] One')
  await expect(notes.editTask(row, 'toggle')).rejects.toThrow('E_TASK_CHANGED')
  expect((await notes.read(id)).bodyMd).toBe('- [ ] One\n- [ ] One')
})
