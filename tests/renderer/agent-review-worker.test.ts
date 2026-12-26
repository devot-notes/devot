import { expect, it, vi } from 'vitest'
import type { CoreApi } from '../../src/renderer/src/core.worker'
import { toWire } from '../../src/renderer/src/storage/wire'
import { newAuthorshipId } from '../../src/core/authorship'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const exposed = vi.hoisted((): { worker?: CoreApi } => ({}))
vi.mock('comlink', async (importOriginal) => ({
  ...(await importOriginal<typeof import('comlink')>()),
  expose: (worker: CoreApi) => {
    exposed.worker = worker
  },
}))

it('routes a client proposal through the main worker and framed SQLite storage, preserving local approval and revocation', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    const storage = tempSqliteAdapter('devot-review-worker-')
    const { books, notes } = coreServices(storage)
    const book = await books.create('Work', null, { aiAccess: true })
    const id = await notes.create('Draft', book)
    await notes.setBody(id, 'First draft')
    await notes.flush()
    await core.init(toWire(storage), 'review')
    const client = { name: 'Test client', session: newAuthorshipId() }
    const request = {
      op: 'notes.propose' as const,
      client,
      note: null,
      args: { edits: [{ id, patches: [{ find: 'draft', replace: 'version' }] }] },
    }
    const stage = async () => {
      const reply = (await core.httpApi(request)) as { id: string }
      expect(reply).toEqual({ id: expect.any(String), status: 'pending' })
      expect(core.pendingAgentBatch(reply.id).actor).toMatchObject({ ...client, kind: 'mcp' })
      expect((await storage.getNote(id))?.bodyMd).toBe('First draft')
      return reply.id
    }
    const operation = await stage()
    await expect(core.httpApi(request)).rejects.toThrow('E_AI_BATCH_BUSY')
    const accepted = await core.approveAgentBatch(operation)
    expect(accepted.items[0]?.outcome).toBe('applied')
    expect((await storage.getNote(id))?.bodyMd).toBe('First version')
    expect((await core.undoAgentBatch(operation)).items[0]?.outcome).toBe('undone')
    const revoked = await stage()
    await books.setAiAccess(book, false)
    expect((await core.approveAgentBatch(revoked)).items[0]?.outcome).toBe('denied')
    expect((await storage.getNote(id))?.bodyMd).toBe('First draft')
    expect(core.agentOperationHistory().map((r) => r.action)).toEqual([
      'approve',
      'undo',
      'approve',
    ])
    await core.init(toWire(storage), 'secondary', { lean: true })
    await expect(core.httpApi(request)).rejects.toThrow('E_CORE_NOT_READY')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('records only committed steps and refreshes the window after a direct edit fails partway', async () => {
  const postMessage = vi.fn<(message: unknown) => void>()
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage,
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    const storage = tempSqliteAdapter('devot-direct-review-')
    const { books, notes } = coreServices(storage)
    const book = await books.create('Work', null, { aiAccess: true })
    const id = await notes.create('Sensitive title', book)
    await notes.setBody(id, 'First draft')
    await notes.flush()
    const before = (await storage.getNote(id))!.bodyVersion
    const wire = toWire(storage)
    wire.putNoteTag = async () => {
      throw new Error('E_STORAGE_FULL private path')
    }
    await core.init(wire, 'direct')
    core.hold(id)
    await core.open(id)
    const client = { name: 'Test client', session: newAuthorshipId() }
    const update = {
      op: 'notes.update' as const,
      client,
      note: id,
      args: { markdown: 'Revised draft', tags: ['unpublished'] },
    }
    await expect(core.httpApi(update)).rejects.toThrow('E_STORAGE_FULL')
    const changed = await storage.getNote(id)
    expect(changed?.bodyMd).toBe('Revised draft')
    const history = core.agentOperationHistory()
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({
      action: 'direct',
      receipt: {
        operation: 'notes.update',
        actor: { kind: 'mcp', ...client },
        outcome: 'partial',
        error: 'E_STORAGE_FULL',
        commits: [
          {
            kind: 'note',
            noteId: id,
            source: book,
            target: book,
            before,
            after: changed!.bodyVersion,
          },
          { kind: 'tag' },
        ],
      },
    })
    expect(JSON.stringify(history)).not.toMatch(/Sensitive|draft|unpublished|private path/)
    expect(postMessage).toHaveBeenCalledWith({ partialApiWrite: true })
    await core.mergeStored()
    expect((await core.read(id)).bodyMd).toBe('Revised draft')
    core.unhold(id)
    postMessage.mockClear()
    await books.setAiAccess(book, false)
    await expect(core.httpApi(update)).rejects.toThrow('E_NOTE_NOT_FOUND')
    expect(core.agentOperationHistory()[0]).toMatchObject({
      receipt: { outcome: 'denied', commits: [] },
    })
    expect(postMessage).not.toHaveBeenCalledWith({ partialApiWrite: true })
    await books.setAiAccess(book, true)
    await core.httpApi({ op: 'notes.append', note: id, args: { text: 'One more line' } })
    const latest = core.agentOperationHistory()
    expect(latest[0]).toMatchObject({
      receipt: {
        actor: { kind: 'http' },
        outcome: 'applied',
        commits: [
          {
            kind: 'note',
            noteId: id,
            before: changed!.bodyVersion,
            after: changed!.bodyVersion + 1,
          },
        ],
      },
    })
    expect(new Set(latest.map((entry) => entry.receipt.id)).size).toBe(3)
    await core.httpApi({ op: 'notes.read', note: id, args: {} })
    expect(core.agentOperationHistory()).toHaveLength(3)
    await core.init(toWire(storage), 'next')
    expect(core.agentOperationHistory()).toEqual([])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('distinguishes moves, tag links, attachments and notebook creation without recording content', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    const storage = tempSqliteAdapter('devot-direct-scope-')
    const { books, notes } = coreServices(storage)
    const book = await books.create('Work', null, { aiAccess: true })
    const id = await notes.create('Draft', book)
    await notes.flush()
    await core.init(toWire(storage), 'scoped')
    const other = (await core.httpApi({
      op: 'notebooks.create',
      note: null,
      args: { name: 'Private name' },
    })) as { id: string }
    await core.httpApi({
      op: 'notes.update',
      note: id,
      args: { notebook: other.id, tags: ['Private tag'] },
    })
    await core.httpApi({
      op: 'notes.files.create',
      note: id,
      args: { name: 'Private photo.png', type: 'image/png', data: 'iVBORw0KGgo=' },
    })
    const history = core.agentOperationHistory()
    expect(history[0]).toMatchObject({
      receipt: { commits: [{ kind: 'file', noteId: id, source: other.id, target: other.id }] },
    })
    expect(history[1]).toMatchObject({
      receipt: {
        commits: expect.arrayContaining([
          expect.objectContaining({ kind: 'note', source: book, target: other.id }),
          expect.objectContaining({
            kind: 'linkTag',
            source: other.id,
            target: other.id,
            present: true,
          }),
        ]),
      },
    })
    expect(history[2]).toMatchObject({ receipt: { commits: [{ kind: 'book', bookId: other.id }] } })
    expect(JSON.stringify(history)).not.toMatch(/Private|iVBOR/)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('stops a direct change if the open editor cannot save and permits retry after recovery', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    const storage = tempSqliteAdapter('devot-direct-preflight-')
    const { books, notes } = coreServices(storage)
    const book = await books.create('Work', null, { aiAccess: true })
    const id = await notes.create('Original', book)
    await notes.flush()
    const wire = toWire(storage)
    let full = true
    const put = wire.putNoteMeta
    wire.putNoteMeta = async (row) => {
      if (full) throw new Error('E_STORAGE_FULL')
      return put(row)
    }
    await core.init(wire, 'editor')
    core.hold(id)
    await core.open(id)
    await core.setTitle(id, 'Local')
    const change = { op: 'notes.append' as const, note: id, args: { text: 'External' } }
    await expect(core.httpApi(change)).rejects.toThrow('E_NOTE_SAVE_FAILED')
    expect(core.agentOperationHistory()[0]).toMatchObject({
      receipt: { outcome: 'failed', error: 'E_NOTE_SAVE_FAILED', commits: [] },
    })
    expect((await storage.getNote(id))?.bodyMd).toBe('')
    full = false
    await core.httpApi(change)
    expect(await storage.getNote(id)).toMatchObject({ title: 'Local', bodyMd: 'External' })
    core.unhold(id)
  } finally {
    vi.unstubAllGlobals()
  }
})
