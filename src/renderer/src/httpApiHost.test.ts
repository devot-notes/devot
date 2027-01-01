import { describe, expect, it, vi } from 'vitest'
import type { HttpApiCall } from '../../core/httpApi'
import { httpApiHost } from './httpApiHost'
import { subscribeMcpActivity, type McpActivity } from './mcpActivity'

const READ = { id: 1, op: 'notes.read', note: 'n1', args: {} }
const TRASH = { id: 2, op: 'notes.trash', note: 'n1', args: {} }

function host(run: (call: HttpApiCall) => Promise<unknown>) {
  const reply = vi.fn<(id: number, result: unknown, error: string | null) => Promise<void>>(
    async () => {},
  )
  const wrote = vi.fn<(notes: readonly string[] | undefined) => void>()
  const applyToOpenNote = vi.fn<(id: string, update: Uint8Array) => void>()
  return {
    take: httpApiHost({ run, reply, wrote, applyToOpenNote }),
    reply,
    wrote,
    applyToOpenNote,
  }
}

describe('httpApiHost', () => {
  it('applies a clip image update locally and replies with the ID only', async () => {
    const update = new Uint8Array([1, 2])
    const h = host(async () => update)
    await h.take({
      id: 1,
      op: 'notes.update',
      clipper: 'a'.repeat(64),
      note: 'n1',
      args: { markdown: 'new' },
    })
    expect(h.applyToOpenNote).toHaveBeenCalledWith('n1', update)
    expect(h.reply).toHaveBeenCalledWith(1, { id: 'n1' }, null)
  })

  it("runs the call and answers its ID with the core's JSON", async () => {
    const h = host(async (call) => ({ id: call.note, title: 'Plan' }))
    await h.take(READ)
    expect(h.reply).toHaveBeenCalledWith(1, { id: 'n1', title: 'Plan' }, null)
    expect(h.wrote).not.toHaveBeenCalled()
  })

  it('answers a failure with its code alone', async () => {
    const h = host(() => Promise.reject(new Error('E_NOTE_NOT_FOUND n1 some text')))
    await h.take(READ)
    expect(h.reply).toHaveBeenCalledWith(1, null, 'E_NOTE_NOT_FOUND')
    const other = host(() => Promise.reject(new Error('no code here')))
    await other.take(READ)
    expect(other.reply).toHaveBeenCalledWith(1, null, 'E_HTTP_API_FAILED')
  })

  it('names the note a write changed when that is all it changed', async () => {
    const h = host(async () => ({}))
    await h.take({ id: 3, op: 'notes.append', note: 'n1', args: { text: 'more' } })
    await h.take({ id: 4, op: 'notes.update', note: 'n1', args: { title: 'Plan' } })
    await h.take({ id: 5, op: 'notes.update', note: 'n1', args: { tags: ['work'] } })
    await h.take(TRASH)
    await h.take({ id: 6, op: 'notes.create', note: null, args: { title: 'New' } })
    expect(h.wrote.mock.calls).toEqual([[['n1']], [['n1']], [undefined], [undefined], [undefined]])
  })

  it('takes a write in as an outside change once it is made, and only then', async () => {
    const h = host(async () => ({ trashed: true }))
    await h.take(TRASH)
    expect(h.wrote).toHaveBeenCalledTimes(1)
    const failing = host(() => Promise.reject(new Error('E_NOTE_NOT_FOUND')))
    await failing.take(TRASH)
    expect(failing.wrote).not.toHaveBeenCalled()
  })

  it('runs calls one at a time, in the order they came', async () => {
    const order: string[] = []
    let release: () => void = () => {}
    const first = new Promise<void>((resolve) => (release = resolve))
    const h = host(async (call) => {
      order.push(`start ${call.op}`)
      if (call.op === 'notes.read') await first
      order.push(`end ${call.op}`)
      return {}
    })
    void h.take(READ)
    const done = h.take(TRASH)
    await Promise.resolve()
    release()
    await done
    expect(order).toEqual([
      'start notes.read',
      'end notes.read',
      'start notes.trash',
      'end notes.trash',
    ])
  })

  it('ignores a payload that is not a request', async () => {
    const run = vi.fn<(call: HttpApiCall) => Promise<unknown>>(async () => ({}))
    const h = host(run)
    await h.take({ id: 'x', op: 'notes.read' })
    await h.take({ ...READ, op: 'notes.purge' })
    expect(run).not.toHaveBeenCalled()
    expect(h.reply).not.toHaveBeenCalled()
  })

  it('goes on when Rust no longer waits for an answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reply = vi.fn<() => Promise<unknown>>(() =>
      Promise.reject(new Error('E_HTTP_API_UNKNOWN')),
    )
    const take = httpApiHost({
      run: async () => ({}),
      reply,
      wrote: () => {},
      applyToOpenNote: () => {},
    })
    await take(READ)
    await take(TRASH)
    expect(reply).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith('W_HTTP_API_ANSWER_FAILED', 'E_HTTP_API_UNKNOWN')
    warn.mockRestore()
  })
})

it('a staged proposal replies with a pending ID and does not invalidate the library', async () => {
  const answer = { id: 'proposal', status: 'pending' }
  const h = host(async () => answer)
  await h.take({ id: 10, op: 'notes.propose', note: null, args: { edits: [] } })
  expect(h.reply).toHaveBeenCalledWith(10, answer, null)
  expect(h.wrote).not.toHaveBeenCalled()
})

describe('MCP note activity', () => {
  const noteId = '01890a5d-ac96-774b-bcce-b302099a8057'
  const client = { name: 'Claude Code', session: 'abcdefghijk' }
  const read = { ...READ, note: noteId, client }

  it('reports only the action, ID and short name after successful calls', async (ctx) => {
    const events: McpActivity[] = []
    const stop = subscribeMcpActivity((event) => events.push(event))
    ctx.onTestFinished(stop)
    const h = host(async () => ({ id: noteId, title: 'private', markdown: 'private' }))
    await h.take(read)
    await h.take({ ...read, op: 'notes.create', note: null })
    await h.take({ ...read, op: 'notes.update' })
    await h.take({ ...read, op: 'notes.append', client: { ...client, name: '/example/private' } })
    stop()
    await h.take(read)
    expect(events).toEqual([
      { noteId, action: 'read', client: 'Claude Code' },
      { noteId, action: 'created', client: 'Claude Code' },
      { noteId, action: 'updated', client: 'Claude Code' },
      { noteId, action: 'updated', client: 'MCP' },
    ])
  })

  it('ignores HTTP calls, denied reads, unrelated IDs, searches and pending proposals', async (ctx) => {
    const notify = vi.fn<() => void>()
    ctx.onTestFinished(subscribeMcpActivity(notify))
    const h = host(async () => ({ id: noteId }))
    await h.take({ ...READ, note: noteId })
    await h.take({ ...read, note: '01890a5d-ac96-774b-bcce-b302099a8058' })
    await h.take({ ...read, note: null, op: 'notes.search' })
    await h.take({ ...read, note: null, op: 'notes.propose' })
    await host(async () => {
      throw new Error('E_NOTE_NOT_FOUND')
    }).take(read)
    expect(notify).not.toHaveBeenCalled()
  })
})
