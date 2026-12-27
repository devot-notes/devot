import type { Writer } from './authorship'
import { errorCode } from './errors'
import type { HttpApiOp } from './httpApi'
import type { StorageAdapter } from './storage'

interface Scope {
  source: string | null
  target: string | null
}
type Commit =
  | ({ kind: 'note'; noteId: string; before: number; after: number } & Scope)
  | ({ kind: 'file'; noteId: string; fileId: string } & Scope)
  | ({ kind: 'linkTag'; noteId: string; tagId: string; present: boolean } & Scope)
  | { kind: 'book'; bookId: string; parentId: string | null }
  | { kind: 'tag'; tagId: string }
  | { kind: 'purge'; noteId: string }

export interface DirectReceipt {
  id: string
  actor: Writer
  operation: HttpApiOp
  outcome: 'applied' | 'unchanged' | 'partial' | 'denied' | 'failed'
  error?: string
  commits: Commit[]
}

// A direct API call can save a body, then fail to update a tag or read back
// the result. Observe this call's completed writes only. Never include request
// arguments, document text or an error message in the session history.
export async function directWrite<T>(
  storage: StorageAdapter,
  operation: Pick<DirectReceipt, 'id' | 'actor' | 'operation'>,
  run: (adapter: StorageAdapter) => Promise<T>,
  record: (receipt: DirectReceipt) => void,
): Promise<T> {
  const commits: Commit[] = []
  const adapter = Object.create(storage) as StorageAdapter
  const noteSaved = (note: Parameters<StorageAdapter['putNoteMeta']>[0]) => {
    commits.push({
      kind: 'note',
      noteId: note.id,
      source: note.aiScope?.source.id ?? null,
      target: note.bookId,
      before: note.bodyVersion,
      after: note.bodyVersion + 1,
    })
  }
  adapter.putNote = async (note) => {
    await storage.putNote(note)
    noteSaved(note)
  }
  adapter.putNoteMeta = async (note) => {
    await storage.putNoteMeta(note)
    noteSaved(note)
  }
  adapter.putTag = async (tag) => {
    await storage.putTag(tag)
    commits.push({ kind: 'tag', tagId: tag.id })
  }
  adapter.putBook = async (book) => {
    await storage.putBook(book)
    commits.push({ kind: 'book', bookId: book.id, parentId: book.parentId })
  }
  adapter.putNoteTag = async (link) => {
    await storage.putNoteTag(link)
    commits.push({
      kind: 'linkTag',
      noteId: link.noteId,
      tagId: link.tagId,
      present: link.present,
      source: link.aiScope?.source.id ?? null,
      target: link.aiScope?.target.id ?? null,
    })
  }
  adapter.putFile = async (file, data) => {
    await storage.putFile(file, data)
    commits.push({
      kind: 'file',
      fileId: file.id,
      noteId: file.noteId,
      source: file.aiScope?.source.id ?? null,
      target: file.aiScope?.target.id ?? null,
    })
  }
  adapter.purgeNote = async (id, at, hlc) => {
    await storage.purgeNote(id, at, hlc)
    commits.push({ kind: 'purge', noteId: id })
  }
  let result: T
  try {
    result = await run(adapter)
  } catch (e) {
    const error = errorCode(e)
    const denied =
      error === 'E_NOTE_NOT_FOUND' || error === 'E_BOOK_NOT_FOUND' || error === 'E_LICENCE_REQUIRED'
    record({
      ...operation,
      commits,
      error,
      outcome: commits.length ? 'partial' : denied ? 'denied' : 'failed',
    })
    throw e
  }
  record({ ...operation, commits, outcome: commits.length ? 'applied' : 'unchanged' })
  return result
}
