import type { BookService } from './books'
import { captureNote } from './capture'
import { saveUpload, type HttpApiCall, type UploadTarget } from './httpApi'
import { MAX_NOTE_LINKS, noteLinks } from './links'
import type { NoteService } from './notes'
import { sha256Hex } from './sha256'
import { lineFeeds } from './text'

// Offline images arrive after the note. Only the creating profile can finish
// that clip, once, while the original body is intact. Never return a note.
interface PendingClip {
  owner: string
  body: string
  expires: number
}
const pending = new WeakMap<NoteService, Map<string, PendingClip>>()

export async function runClipperCall(
  call: HttpApiCall,
  notes: NoteService,
  books: BookService,
  files: UploadTarget,
) {
  const { op, clipper, note, args } = call
  if (!clipper) throw new Error('E_HTTP_CLIP_REFUSED')
  if (op === 'notebooks.list') {
    return { notebooks: (await books.list()).map(({ id, name }) => ({ id, name })) }
  }
  const clips = pending.get(notes) ?? new Map<string, PendingClip>()
  const markdown = args['markdown']
  if (op === 'notes.create') {
    const { title, notebook } = args
    if (typeof title !== 'string' || typeof markdown !== 'string' || typeof notebook !== 'string')
      throw new Error('E_HTTP_BODY_INVALID')
    const bookId = notebook === 'unfiled' ? null : notebook
    if (bookId !== null && !(await books.list()).some((book) => book.id === bookId))
      throw new Error('E_BOOK_NOT_FOUND')
    if (noteLinks(markdown).length > MAX_NOTE_LINKS) throw new Error('E_NOTE_LINKS_TOO_MANY')
    const id = await captureNote(notes, { title, markdown, bookId })
    if (clips.size >= 16) clips.delete(clips.keys().next().value!)
    clips.set(id, {
      owner: clipper,
      body: sha256Hex(lineFeeds(markdown)),
      expires: Date.now() + 600_000,
    })
    pending.set(notes, clips)
    return { id }
  }
  const clip = note && clips.get(note)
  if (!note || !clip || clip.owner !== clipper || clip.expires <= Date.now())
    throw new Error('E_HTTP_CLIP_REFUSED')
  if (op === 'notes.files.create') {
    if (sha256Hex((await notes.read(note)).bodyMd) !== clip.body)
      throw new Error('E_HTTP_CLIP_REFUSED')
    return saveUpload(files, note, args)
  }
  if (op !== 'notes.update' || typeof markdown !== 'string' || Object.keys(args).length !== 1)
    throw new Error('E_HTTP_CLIP_REFUSED')
  if (noteLinks(markdown).length > MAX_NOTE_LINKS) throw new Error('E_NOTE_LINKS_TOO_MANY')
  clips.delete(note)
  const update = await notes.rewriteBody(note, (current) => {
    if (sha256Hex(current) !== clip.body) throw new Error('E_HTTP_CLIP_REFUSED')
    return markdown
  })
  await notes.flush()
  return update
}
