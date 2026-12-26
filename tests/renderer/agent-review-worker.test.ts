import { expect, it, vi } from 'vitest'
import type { CoreApi } from '../../src/renderer/src/core.worker'
import { toWire } from '../../src/renderer/src/storage/wire'
import { newAuthorshipId } from '../../src/core/authorship'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const exposed = vi.hoisted(() => vi.fn<(core: CoreApi) => void>())
vi.mock('comlink', async (importOriginal) => ({
  ...(await importOriginal<typeof import('comlink')>()),
  expose: exposed,
}))

it('routes a client proposal through the main worker and framed SQLite storage, preserving local approval and revocation', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.mock.calls[0]![0]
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
    expect(core.agentBatchHistory().map((r) => r.action)).toEqual(['approve', 'undo', 'approve'])
    await core.init(toWire(storage), 'secondary', { lean: true })
    await expect(core.httpApi(request)).rejects.toThrow('E_CORE_NOT_READY')
  } finally {
    vi.unstubAllGlobals()
  }
})
