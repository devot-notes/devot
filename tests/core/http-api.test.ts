// The local HTTP API's contract on the core's side, on real SQLite: every call
// Rust routes a request to (tests/support/http-api-calls.json, which the Rust
// router is checked against too) runs through the AI service on storage
// without AI queries of its own, as the app's is, and answers its JSON.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createAiService,
  createBookService,
  createClock,
  createIdGenerator,
  createNoteService,
  createTagService,
  HTTP_API_OPS,
  HTTP_API_WRITES,
  newWriter,
  readHttpApiRequest,
  runHttpApiCall,
  writerOfCall,
  type HttpApiCall,
  type StorageAdapter,
} from '../../src/core'

import { type SqliteAdapter, tempSqliteAdapter } from '../support/sqlite-adapter'
import { runClipperCall } from '../../src/core/clipper'
import { MAX_NOTE_LINKS } from '../../src/core/links'

const HTTP_WRITER = newWriter('http', '', 'mac1api')

interface ContractCase {
  name: string
  method: string
  target: string
  body?: unknown
  status: number
  call: HttpApiCall
}

const CASES = JSON.parse(
  readFileSync(join(__dirname, '../support/http-api-calls.json'), 'utf8'),
) as ContractCase[]

/** The app's storage has none of AiStorage's own queries. */
function plain(adapter: SqliteAdapter): StorageAdapter {
  const {
    searchNotesInBooks: _search,
    countNotesInBooks: _count,
    noteTags: _noteTags,
    tagsInBooks: _tags,
    ...rest
  } = adapter
  return rest
}

async function world() {
  const adapter = tempSqliteAdapter('devot-http-api-')
  const clock = createClock('mac1')
  const newId = createIdGenerator()
  const books = createBookService({ storage: adapter, clock, newId })
  const notes = createNoteService({ storage: adapter, clock, newId, saveDelayMs: 5 })
  const tags = createTagService({ storage: adapter, clock, newId })
  const shared = await books.create('Shared', null, { aiAccess: true })
  const priv = await books.create('Private', null)
  const note = await notes.create('Kiwi pie', shared)
  await notes.setBody(note, 'Bake a kiwi pie on Sunday.\n')
  await tags.addToNote(note, 'fruit')
  const hidden = await notes.create('Private kiwi', priv)
  await notes.setBody(hidden, 'A private kiwi pie.\n')
  await tags.addToNote(hidden, 'secret')
  await notes.flush()
  await notes.release(note)
  const api = createAiService({
    storage: plain(adapter),
    clock: createClock('mac1api'),
    newId: createIdGenerator(),
    writer: () => HTTP_WRITER,
  })
  const run = (call: HttpApiCall) =>
    runHttpApiCall(
      api,
      call,
      { storage: adapter, newId },
      async (prepare) => (await prepare()).preview,
    )
  return { adapter, notes, books, newId, shared, priv, note, hidden, run }
}

it('a paired clipper can save without AI access, never read notes, and only finish its own unchanged clips', async () => {
  const w = await world()
  await w.books.setAiAccess(w.shared, false)
  const clipper = 'a'.repeat(64)
  const run = (
    op: HttpApiCall['op'],
    note: string | null = null,
    args: HttpApiCall['args'] = {},
    owner = clipper,
  ) => {
    const request = readHttpApiRequest({ id: 1, op, note, args, clipper: owner })!
    return runClipperCall(request.call, w.notes, w.books, { storage: w.adapter, newId: w.newId })
  }
  expect(await run('notebooks.list')).toEqual({
    notebooks: expect.arrayContaining([{ id: w.priv, name: 'Private' }]),
  })
  expect(await w.run({ op: 'notebooks.list', args: {}, note: null })).toEqual({ notebooks: [] })
  const image = { name: 'photo.png', type: 'image/png', data: 'iVBORw0KGgo=' }
  await expect(run('notes.read', w.hidden)).rejects.toThrow('E_HTTP_CLIP_REFUSED')
  await expect(run('notes.files.create', w.hidden, image)).rejects.toThrow('E_HTTP_CLIP_REFUSED')
  await expect(run('notes.update', w.hidden, { markdown: 'no' })).rejects.toThrow(
    'E_HTTP_CLIP_REFUSED',
  )
  const create = async (notebook: string) => {
    const made = (await run('notes.create', null, {
      notebook,
      title: 'Page',
      markdown: 'Article',
    })) as { id: string }
    expect(made).toEqual({ id: expect.any(String) })
    return made.id
  }
  const before = await w.notes.list()
  await expect(
    run('notes.create', null, {
      title: 'Page',
      notebook: 'unfiled',
      markdown: Array.from({ length: MAX_NOTE_LINKS + 1 }, () => 'devot://note/' + w.newId()).join(
        ' ',
      ),
    }),
  ).rejects.toThrow('E_NOTE_LINKS_TOO_MANY')
  expect(await w.notes.list()).toEqual(before)
  const id = await create('unfiled')
  expect(await w.notes.read(id)).toMatchObject({ bookId: null, bodyMd: 'Article' })
  await expect(
    run('notes.update', id, {
      markdown: Array.from({ length: MAX_NOTE_LINKS + 1 }, () => 'devot://note/' + w.newId()).join(
        ' ',
      ),
    }),
  ).rejects.toThrow('E_NOTE_LINKS_TOO_MANY')
  expect(await w.notes.read(id)).toMatchObject({ bodyMd: 'Article' })
  await w.notes.flush()
  await expect(run('notes.files.create', id, image, 'b'.repeat(64))).rejects.toThrow(
    'E_HTTP_CLIP_REFUSED',
  )
  await expect(run('notes.files.create', id, image)).resolves.toMatchObject({
    url: expect.stringMatching(/^devot:/),
  })
  expect(await run('notes.update', id, { markdown: 'Offline' })).toBeInstanceOf(Uint8Array)
  await expect(run('notes.update', id, { markdown: 'again' })).rejects.toThrow(
    'E_HTTP_CLIP_REFUSED',
  )
  const other = await create(w.priv)
  await w.notes.setBody(other, 'Edited')
  await expect(run('notes.files.create', other, image)).rejects.toThrow('E_HTTP_CLIP_REFUSED')
  await expect(run('notes.update', other, { markdown: 'lost' })).rejects.toThrow(
    'E_HTTP_CLIP_REFUSED',
  )
  expect(await w.notes.read(other)).toMatchObject({ bookId: w.priv, bodyMd: 'Edited' })
  expect(await w.run({ op: 'notebooks.list', args: {}, note: null })).toEqual({ notebooks: [] })
})

const withNote = (call: HttpApiCall, id: string): HttpApiCall => ({
  ...call,
  args: JSON.parse(JSON.stringify(call.args).replaceAll('{note}', id)),
  note: call.note === null ? null : call.note.replace('{note}', id),
})

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

type World = Awaited<ReturnType<typeof world>>

const sharedRef = (w: World) => ({ id: w.shared, name: 'Shared' })
const readNote = (w: World) => ({
  id: w.note,
  title: 'Kiwi pie',
  notebook: sharedRef(w),
  status: 'none',
  pinned: false,
  tags: ['fruit'],
  createdAt: expect.stringMatching(ISO),
  updatedAt: expect.stringMatching(ISO),
  bodyVersion: 2,
  markdown: 'Bake a kiwi pie on Sunday.\n',
})

/** Each contract case's answer, by name. */
const EXPECTED: Record<string, (w: World) => unknown> = {
  'propose a batch': () => ({ id: expect.any(String), status: 'pending' }),
  'list notebooks': (w) => ({ notebooks: [{ ...sharedRef(w), notes: 1 }] }),
  'create a notebook': () => ({ id: expect.any(String), name: 'Ideas' }),
  'list tags': () => ({ tags: [{ name: 'fruit', notes: 1 }] }),
  'search notes': (w) => ({
    results: [
      {
        id: w.note,
        title: 'Kiwi pie',
        notebook: sharedRef(w),
        updatedAt: expect.stringMatching(ISO),
        snippet: 'Bake a kiwi pie on Sunday.',
      },
    ],
  }),
  'create a note': (w) => ({ id: expect.any(String), title: 'Plan', notebook: sharedRef(w) }),
  'read a note': readNote,
  'attach an image': () => ({
    id: expect.any(String),
    url: expect.stringMatching(/^devot:\/\/file\//),
  }),
  'update a note with patches': (w) => ({
    ...readNote(w),
    bodyVersion: 3,
    title: 'Kiwi pie, again',
    tags: ['baking', 'fruit'],
    status: 'active',
    markdown: 'Bake a lime pie on Sunday.\n',
  }),
  "update a note's whole body": (w) => ({
    ...readNote(w),
    bodyVersion: 3,
    markdown: 'A new body.\n',
  }),
  'append under a heading': (w) => ({
    ...readNote(w),
    bodyVersion: 3,
    markdown: 'Bake a kiwi pie on Sunday.\nAlso lime.\n',
  }),
  'move a note to the Trash': (w) => ({ id: w.note, title: 'Kiwi pie', trashed: true }),
}

describe('every routed call answers its JSON', () => {
  it('binds an external file write to the allowed notebook without returning the grant', async () => {
    const w = await world()
    const put = vi.spyOn(w.adapter, 'putFile')
    const args = { name: 'photo.png', type: 'image/png', data: 'iVBORw0KGgo=' }
    const result = await w.run({ op: 'notes.files.create', note: w.note, args })
    const book = (await w.adapter.listBooks()).find((b) => b.id === w.shared)!
    const grant = { id: w.shared, aiAccessHlc: book.aiAccessHlc, deletedHlc: null }
    expect(put.mock.calls[0]?.[0]).toMatchObject({
      noteId: w.note,
      aiScope: { source: grant, target: grant, insert: false },
    })
    expect(result).not.toHaveProperty('aiScope')
  })

  it('stores decoded image bytes on the named note and refuses invalid uploads without writing', async () => {
    const w = await world()
    const args = { name: 'photo.png', type: 'image/png', data: 'iVBORw0KGgo=' }
    const made = (await w.run({ op: 'notes.files.create', note: w.note, args })) as {
      id: string
      url: string
    }
    expect(made.url).toBe(`devot://file/${made.id}`)
    expect(
      w.adapter.db.prepare('SELECT note_id, mime, data FROM files WHERE id = ?').get(made.id),
    ).toEqual({ note_id: w.note, mime: 'image/png', data: Buffer.from(args.data, 'base64') })
    for (const [changed, code] of [
      [{ data: '' }, 'E_FILE_SIZE_INVALID'],
      [{ data: 'invalid!' }, 'E_FILE_BODY_INVALID'],
      [{ data: Buffer.from('<svg/>').toString('base64') }, 'E_FILE_TYPE_REFUSED'],
      [{ type: 'image/jpeg' }, 'E_FILE_TYPE_REFUSED'],
      [{ name: '' }, 'E_FILE_NAME_INVALID'],
      [{ data: 'a'.repeat(2 * 1024 * 1024) }, 'E_HTTP_BODY_TOO_LARGE'],
    ] as const) {
      await expect(
        w.run({ op: 'notes.files.create', note: w.note, args: { ...args, ...changed } }),
      ).rejects.toThrow(code)
    }
    expect(w.adapter.db.prepare('SELECT count(*) AS n FROM files').get()).toEqual({ n: 1 })
  })
  it('covers every call the core knows, each once at least', () => {
    expect(new Set(CASES.map((c) => c.call.op))).toEqual(new Set(HTTP_API_OPS))
    expect(CASES.map((c) => c.name).sort()).toEqual(Object.keys(EXPECTED).sort())
    for (const c of CASES) {
      expect(c.status).toBe(c.call.op.endsWith('.create') ? 201 : 200)
      expect(HTTP_API_WRITES.includes(c.call.op)).toBe(c.method !== 'GET')
    }
  })

  it.each(CASES.map((c) => [c.name, c] as const))('%s', async (name, c) => {
    const w = await world()
    const answer = await w.run(withNote(c.call, w.note))
    // A round trip through JSON, as Rust sends it on.
    expect(JSON.parse(JSON.stringify(answer))).toEqual(answer)
    expect(answer).toEqual(EXPECTED[name]?.(w))
  })

  it('makes the note it answers with, and trashes the note it names', async () => {
    const w = await world()
    const made = (await w.run({
      op: 'notes.create',
      note: null,
      args: { title: 'Plan', markdown: '# Plan\n', notebook: 'Shared' },
    })) as { id: string }
    expect((await w.adapter.getNote(made.id))?.bodyMd).toBe('# Plan\n')
    const rows = await w.adapter.listAgentWrites(10)
    expect(rows.map((r) => [r.noteId, r.kind, r.name, r.created])).toEqual([
      [made.id, 'http', '', true],
    ])
    await w.run({ op: 'notes.trash', note: w.note, args: {} })
    expect(await w.adapter.getNote(w.note)).toBeNull()
    expect(await w.adapter.getNote(w.note, { trashed: true })).not.toBeNull()
  })
})

describe('the API sees only what AI may', () => {
  it('reads typed properties at source offsets in the same visible revision', async () => {
    const w = await world()
    const body = '---\ntitle: 🚢\nscore: 1\nscore: 3\nready: true\n---\nBody'
    await w.notes.setBody(w.note, body)
    await w.notes.flush()
    const search = await w.run({
      op: 'notes.search',
      note: null,
      args: { query: 'property:score=3' },
    })
    expect(search).toMatchObject({
      results: [
        {
          id: w.note,
          property: {
            key: 'score',
            at: body.lastIndexOf('score'),
            bodyVersion: (await w.adapter.getNote(w.note))!.bodyVersion,
          },
        },
      ],
    })
    expect(await w.run({ op: 'notes.read', note: w.note, args: {} })).toMatchObject({
      bodyVersion: (await w.adapter.getNote(w.note))!.bodyVersion,
      properties: [
        { key: 'score', at: body.lastIndexOf('score'), value: 3 },
        { key: 'ready', at: body.indexOf('ready'), value: true },
      ],
    })
  })

  it('identifies link locations in the granted source revision', async () => {
    const w = await world()
    const body = '🚢 [plan](devot://note/' + w.hidden + ')'
    await w.notes.setBody(w.note, body)
    await w.notes.flush()
    const reply = await w.run({
      op: 'notes.search',
      note: null,
      args: { query: 'link:' + w.hidden },
    })
    expect(reply).toMatchObject({
      results: [
        {
          id: w.note,
          link: {
            at: body.indexOf('devot:'),
            targetId: w.hidden,
            bodyVersion: (await w.adapter.getNote(w.note))!.bodyVersion,
          },
        },
      ],
    })
  })

  it('returns the current task position only for an accessible note', async () => {
    const w = await world()
    const body = '🚢 Ship in prose.\n- [ ] Ship today\nUnrelated text.'
    for (const id of [w.note, w.hidden]) await w.notes.setBody(id, body)
    await w.notes.flush()
    const reply = await w.run({ op: 'notes.search', note: null, args: { query: 'task-todo:ship' } })
    const bodyVersion = (await w.adapter.getNote(w.note))!.bodyVersion
    const read = () => w.run({ op: 'notes.read', note: w.note, args: {} })
    expect(await read()).toMatchObject({ bodyVersion, markdown: body })
    expect(reply).toMatchObject({
      results: [
        {
          id: w.note,
          snippet: 'Ship today',
          task: {
            at: body.indexOf('[ ]') + 1,
            checked: false,
            bodyVersion,
          },
        },
      ],
    })
    await w.notes.setBody(w.note, 'Updated\n' + body)
    await w.notes.flush()
    expect(await read()).toMatchObject({ bodyVersion: bodyVersion + 1 })
  })

  it('never finds, reads, changes or trashes a note in a notebook without AI access', async () => {
    const w = await world()
    const hidden = w.hidden
    const search = (await w.run({
      op: 'notes.search',
      note: null,
      args: { query: 'private' },
    })) as {
      results: unknown[]
    }
    expect(search.results).toEqual([])
    for (const call of [
      { op: 'notes.read', note: hidden, args: {} },
      { op: 'notes.update', note: hidden, args: { title: 'Mine' } },
      { op: 'notes.append', note: hidden, args: { text: 'Mine' } },
      { op: 'notes.trash', note: hidden, args: {} },
      {
        op: 'notes.files.create',
        note: hidden,
        args: { name: 'photo.png', type: 'image/png', data: 'iVBORw0KGgo=' },
      },
    ] as const) {
      await expect(w.run(call)).rejects.toThrow('E_NOTE_NOT_FOUND')
    }
    await expect(
      w.run({
        op: 'notes.create',
        note: null,
        args: { title: 'x', markdown: '', notebook: w.priv },
      }),
    ).rejects.toThrow('E_BOOK_NOT_FOUND')
    const stored = await w.adapter.getNote(hidden)
    expect(stored?.title).toBe('Private kiwi')
    expect(await w.run({ op: 'tags.list', note: null, args: {} })).toEqual({
      tags: [{ name: 'fruit', notes: 1 }],
    })
  })

  it('appends under a heading as the client, refuses a missing heading, and leaves out what the schema does not know', async () => {
    const w = await world()
    await w.run({
      op: 'notes.update',
      note: w.note,
      args: { markdown: '## Plan\n- kiwi\n\n## Notes\n' },
    })
    const appended = (await w.run({
      op: 'notes.append',
      note: w.note,
      args: { text: '- lime\r\n', heading: 'plan', position: 'append' },
    })) as { markdown: string }
    expect(appended.markdown).toBe('## Plan\n- kiwi\n- lime\n\n## Notes\n')
    const prepended = (await w.run({
      op: 'notes.append',
      note: w.note,
      args: { text: '- first', heading: 'Plan', position: 'prepend', separator: 'newline' },
    })) as { markdown: string }
    expect(prepended.markdown).toBe('## Plan\n- first\n- kiwi\n- lime\n\n## Notes\n')
    await expect(
      w.run({ op: 'notes.append', note: w.note, args: { text: 'x', heading: 'Missing' } }),
    ).rejects.toThrow('E_HEADING_NOT_FOUND')
    await expect(w.run({ op: 'notes.append', note: w.note, args: { text: '\n' } })).rejects.toThrow(
      'E_APPEND_TEXT_EMPTY',
    )
    for (const args of [
      { text: 1 },
      { text: 'x', position: 'middle' },
      { text: 'x', separator: 'space' },
      { text: 'x', heading: 3 },
    ]) {
      await expect(w.run({ op: 'notes.append', note: w.note, args })).rejects.toThrow(
        'E_HTTP_API_ARGS_INVALID',
      )
    }
    const rows = await w.adapter.listAgentWrites(10)
    expect(rows.filter((r) => r.noteId === w.note).map((r) => r.kind)).toEqual([
      'http',
      'http',
      'http',
    ])
    expect((await w.adapter.getNote(w.note))?.bodyMd).toBe(prepended.markdown)
  })

  it('writes metadata with its own HLCs and keeps the body text it replaced in history', async () => {
    const w = await world()
    await w.run({ op: 'notes.update', note: w.note, args: { title: 'Lime pie' } })
    await w.run({ op: 'notes.update', note: w.note, args: { markdown: 'Gone.\n' } })
    const stored = await w.adapter.getNote(w.note)
    expect(stored?.title).toBe('Lime pie')
    expect(stored?.titleHlc).toContain('mac1api')
    const history = await w.notes.history(w.note)
    const bodies = history.filter((e) => e.kind === 'body')
    expect(bodies.length).toBeGreaterThan(0)
  })
})

describe('the request Rust sends the window', () => {
  it('reads a request with its ID, call, note and arguments', () => {
    expect(readHttpApiRequest({ id: 7, op: 'notes.read', note: 'n', args: {} })).toEqual({
      id: 7,
      call: { op: 'notes.read', note: 'n', args: {} },
    })
  })

  it('refuses any other shape', () => {
    for (const payload of [
      null,
      'notes.read',
      { id: -1, op: 'notes.read', note: null, args: {} },
      { id: 1.5, op: 'notes.read', note: null, args: {} },
      { id: 1, op: 'notes.purge', note: null, args: {} },
      { id: 1, op: 'notes.read', note: 3, args: {} },
      { id: 1, op: 'notes.read', note: null, args: [] },
      { id: 1, op: 'notes.read', note: null },
    ]) {
      expect(readHttpApiRequest(payload)).toBeNull()
    }
  })

  it('refuses arguments of the wrong type with a code', async () => {
    const w = await world()
    for (const call of [
      { op: 'notes.create', note: null, args: { title: 1, markdown: '', notebook: 'Shared' } },
      { op: 'notes.search', note: null, args: { query: 'kiwi', limit: 'many' } },
      { op: 'notes.update', note: w.note, args: { tags: [1] } },
      { op: 'notes.update', note: w.note, args: { status: 'urgent' } },
      { op: 'notes.update', note: w.note, args: { patches: [{ find: 'a' }] } },
      { op: 'notes.read', note: null, args: {} },
    ] as const) {
      await expect(w.run(call)).rejects.toThrow('E_HTTP_API_ARGS_INVALID')
    }
    await expect(
      w.run({ op: 'notes.update', note: w.note, args: { markdown: 'a', patches: [] } }),
    ).rejects.toThrow('E_AI_BODY_CONFLICT')
  })
})

describe('calls of the MCP bridge', () => {
  const SESSION = 'AbCdEfGhIjK'

  it('only reaches shared notes for a bridge client, including after permission changes', async () => {
    const w = await world()
    const client = { name: 'Fixture', session: SESSION }
    const read = (note: string) => w.run({ client, op: 'notes.read', note, args: {} })
    const write = (note: string) =>
      w.run({ client, op: 'notes.update', note, args: { markdown: 'Updated' } })
    expect(await read(w.note)).toMatchObject({ markdown: 'Bake a kiwi pie on Sunday.\n' })
    await expect(read(w.hidden)).rejects.toThrow('E_NOTE_NOT_FOUND')
    await expect(write(w.hidden)).rejects.toThrow('E_NOTE_NOT_FOUND')
    await write(w.note)
    expect(await read(w.note)).toMatchObject({ markdown: 'Updated' })
    await w.books.setAiAccess(w.shared, false)
    await expect(read(w.note)).rejects.toThrow('E_NOTE_NOT_FOUND')
    await expect(write(w.note)).rejects.toThrow('E_NOTE_NOT_FOUND')
    expect((await w.adapter.getNote(w.hidden))?.bodyMd).toBe('A private kiwi pie.\n')
  })

  it('reads a client from the event, and refuses one that is not shaped as Rust sends it', () => {
    const payload = { id: 1, op: 'tags.list', note: null, args: {} }
    expect(readHttpApiRequest(payload)?.call.client).toBeUndefined()
    const client = { name: 'Claude Code', session: SESSION }
    expect(readHttpApiRequest({ ...payload, client })?.call.client).toEqual(client)
    for (const bad of [
      null,
      3,
      { name: 'x' },
      { name: 3, session: SESSION },
      { name: 'x', session: 'short' },
      { name: 'x', session: 'AbCdEfGhIj!' },
    ]) {
      expect(readHttpApiRequest({ ...payload, client: bad })).toBeNull()
    }
  })

  it('writes as the client, kind mcp, with the bridge run as its session; anything else as http', () => {
    const call: HttpApiCall = { op: 'tags.list', note: null, args: {} }
    expect(writerOfCall(call, HTTP_WRITER)).toBe(HTTP_WRITER)
    expect(
      writerOfCall({ ...call, client: { name: 'Codex', session: SESSION } }, HTTP_WRITER),
    ).toEqual({ session: SESSION, kind: 'mcp', name: 'Codex', process: HTTP_WRITER.process })
  })
})

it('a proposal discloses no preview and cannot approve itself or edit a note', async () => {
  const w = await world()
  const edit = { id: w.note, patches: [{ find: 'kiwi', replace: 'lime' }] }
  const propose = (args: Record<string, unknown>) =>
    w.run({ op: 'notes.propose', note: null, args })
  expect(await propose({ edits: [edit] })).toEqual({ id: expect.any(String), status: 'pending' })
  await expect(propose({ edits: [edit], approve: true })).rejects.toThrow('E_HTTP_API_ARGS_INVALID')
  await expect(propose({ edits: [{ ...edit, id: w.hidden }] })).rejects.toThrow('E_NOTE_NOT_FOUND')
  expect((await w.adapter.getNote(w.note))?.bodyMd).toBe('Bake a kiwi pie on Sunday.\n')
})
