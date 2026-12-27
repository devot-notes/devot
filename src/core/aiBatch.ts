import type { AiPatch } from './ai'
import { allowedOf, currentSources } from './aiAccess'
import type { Writer } from './authorship'
import { foldUnchanged, lineDiff, type DiffBlock } from './diff'
import { errorCode } from './errors'
import type { NoteService } from './notes/types'
import type { BookRecord, NoteRecord, StorageAdapter } from './storage'
import { utf8Length } from './text'

export interface BatchEdit {
  id: string
  patches: readonly AiPatch[]
}
interface Source {
  id: string
  bookId: string
  bodyVersion: number
}
interface Plan extends Source {
  book: BookRecord
  original: string
  proposed: string
}
interface Change extends Source {
  bookName: string
  title: string
  diff: DiffBlock[]
}
interface Outcome {
  id: string
  bookId: string
  before: number
  after?: number
  writeId?: string
  outcome: 'applied' | 'undone' | 'conflict' | 'denied' | 'failed'
}
interface Operation {
  id: string
  actor: Writer
}
export interface BatchReceipt extends Operation {
  items: Outcome[]
}
export interface BatchProposal {
  preview: Operation & { items: Change[] }
  cancel: () => void
  approve: () => Promise<{ receipt: BatchReceipt; undo: () => Promise<BatchReceipt> }>
}

interface Context {
  storage: StorageAdapter
  writer: () => Writer
  newId: () => string
  visible: (id: string) => Promise<{ record: NoteRecord; book: BookRecord }>
  patch: (body: string, patches: readonly AiPatch[]) => string
  adapter: (book: BookRecord) => StorageAdapter
  notesFor: (storage: StorageAdapter) => NoteService
  atomically: <T>(work: () => Promise<T>) => Promise<T>
}
const conflict = () => new Error('E_AI_BATCH_CONFLICT')
const closed = () => new Error('E_AI_BATCH_CLOSED')
const denied = () => new Error('E_NOTE_NOT_FOUND')
const invalid = () => new Error('E_AI_BATCH_INVALID')
const LIMIT = 1024 * 1024

// A normal save can merge after a lost race. Approval covers exactly one
// transition, including the original revision, notebook grant and resulting text.
async function change(ctx: Context, plan: Plan, actor: Writer, undoId?: string): Promise<Outcome> {
  const { id, bookId, book } = plan
  const before = plan.bodyVersion + (undoId ? 1 : 0)
  const base = { id, bookId, before }
  const expected = undoId ? plan.original : plan.proposed
  try {
    return await ctx.atomically(async (): Promise<Outcome> => {
      const live = await ctx.visible(id)
      if (
        live.book.id !== bookId ||
        live.book.aiAccessHlc !== book.aiAccessHlc ||
        live.book.deletedHlc !== book.deletedHlc
      )
        throw denied()
      if (live.record.bodyVersion !== before) throw conflict()
      const adapter = ctx.adapter(book)
      const put = adapter.putNote
      let validated = false
      let committed = false
      adapter.putNoteMeta = async () => {
        throw conflict()
      }
      adapter.putNote = async (row) => {
        if (
          !validated ||
          committed ||
          row.id !== id ||
          row.bookId !== bookId ||
          row.bodyVersion !== before ||
          row.bodyMd !== expected ||
          row.deletedAt !== null
        )
          throw conflict()
        try {
          await put(row)
        } catch (e) {
          if (errorCode(e) === 'E_NOTE_BODY_STALE') throw conflict()
          throw e
        }
        committed = true
      }
      const notes = ctx.notesFor(adapter)
      let writeId = undoId
      try {
        if (undoId) {
          const reversed = await notes.undoAgentWrite(id, undoId)
          if (reversed.writes !== 1 || reversed.dropped) throw conflict()
        } else {
          writeId =
            (await notes.agentWrite(id, { writer: actor, markdown: expected, fields: [] })) ??
            undefined
          if (!writeId) throw conflict()
        }
        validated = true
      } finally {
        await notes.release(id)
      }
      if (!writeId || !committed) throw conflict()
      return { ...base, after: before + 1, writeId, outcome: undoId ? 'undone' : 'applied' }
    })
  } catch (e) {
    const code = errorCode(e)
    return {
      ...base,
      outcome:
        code === 'E_AI_BATCH_CONFLICT'
          ? 'conflict'
          : code === 'E_NOTE_NOT_FOUND' || code === 'E_BOOK_NOT_FOUND'
            ? 'denied'
            : 'failed',
    }
  }
}

// Only the trusted host retains these single-use callbacks. A preview DTO
// carries neither the grant stamps nor anything that can authorize a write.
export async function previewBatch(
  ctx: Context,
  input: readonly BatchEdit[],
): Promise<BatchProposal> {
  if (!input.length || input.length > 50 || new Set(input.map((e) => e.id)).size !== input.length)
    throw invalid()
  const actor = { ...ctx.writer() }
  const operationId = ctx.newId()
  const operation = () => ({ id: operationId, actor: { ...actor } })
  const plans: Plan[] = []
  const items: Change[] = []
  let sent = 0
  for (const { patches } of input) {
    if (!patches.length || patches.length > 50) throw invalid()
    for (const { find, replace } of patches) {
      sent += utf8Length(find) + utf8Length(replace)
      if (sent > LIMIT) throw invalid()
    }
  }
  const edits = input.map(({ id, patches }) => ({
    id,
    patches: patches.map(({ find, replace }) => ({ find, replace })),
  }))
  const grants = allowedOf(await ctx.storage.listBooks())
  let bytes = 0
  for (const edit of edits) {
    const { record, book } = await ctx.visible(edit.id)
    const start = grants.get(book.id)
    if (!start || start.aiAccessHlc !== book.aiAccessHlc || start.deletedHlc !== book.deletedHlc)
      throw denied()
    const original = record.bodyMd
    bytes += utf8Length(original)
    if (bytes > LIMIT) throw invalid()
    const proposed = ctx.patch(original, edit.patches)
    bytes += utf8Length(proposed)
    if (bytes > LIMIT || original === proposed) throw invalid()
    const source = { id: record.id, bookId: book.id, bodyVersion: record.bodyVersion }
    plans.push({ ...source, book, original, proposed })
    items.push({
      ...source,
      title: record.title,
      bookName: book.name,
      diff: foldUnchanged(lineDiff(original, proposed)),
    })
  }
  if ((await currentSources(ctx.storage, grants, plans)).length !== plans.length) throw denied()
  let open = true
  return {
    preview: { ...operation(), items },
    cancel() {
      open = false
      plans.length = 0
    },
    async approve() {
      if (!open) throw closed()
      open = false
      const applied: { plan: Plan; writeId: string }[] = []
      const results: Outcome[] = []
      for (const plan of plans.splice(0)) {
        const result = await change(ctx, plan, actor)
        results.push(result)
        if (result.writeId) applied.push({ plan, writeId: result.writeId })
      }
      let available = true
      return {
        receipt: { ...operation(), items: results },
        async undo() {
          if (!available) throw closed()
          available = false
          const reversed: Outcome[] = []
          for (const { plan, writeId } of applied.splice(0))
            reversed.push(await change(ctx, plan, actor, writeId))
          return { ...operation(), items: reversed }
        },
      }
    },
  }
}
