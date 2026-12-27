// Batch changes: one change applied to several notes at once (the note list's multiple selection). Each note gets its own write through the note and tag services,
// so each carries its own HLC and history event, as if changed alone. A note that fails does not stop the rest: the result says which changed and which did not.

import { errorCode } from './errors'
import { isHlcText } from './hlc'
import { isRecord } from './isRecord'
import type { NoteService } from './notes'
import type { ExpectedStatus, StatusWrite } from './notes/types'
import { NOTE_STATUSES, type NoteStatus } from './storage'
import type { TagService } from './tags'

export type BatchChange =
  | { kind: 'book'; bookId: string | null }
  | { kind: 'status'; status: NoteStatus; expected?: Readonly<Record<string, ExpectedStatus>> }
  | { kind: 'pinned'; pinned: boolean }
  | { kind: 'addTag'; name: string }
  | { kind: 'putTag'; tagId: string }
  | { kind: 'removeTag'; tagId: string }
  | { kind: 'trash' }
  | { kind: 'restore' }
  | { kind: 'purge' }

export interface BatchResult {
  /** Only rows this operation wrote, in selection order. Already matching rows are omitted. */
  changed: string[]
  /** Returned only for guarded board writes, for this window's in-memory Undo. */
  statusHlcs?: Record<string, StatusWrite>
  failed: { id: string; code: string }[]
}

export interface BatchServices {
  notes: NoteService
  tags: TagService
}

const BATCH_KINDS: ReadonlySet<string> = new Set([
  'book',
  'status',
  'pinned',
  'addTag',
  'putTag',
  'removeTag',
  'trash',
  'restore',
  'purge',
])

// A second action can otherwise overtake the first while a notebook or tag is resolved.
// Keep independent libraries independent and let a rejected action release its turn.
const turns = new WeakMap<NoteService, Promise<void>>()

/** A change invalid for every note (unknown kind or status, a notebook that is not live, a bad tag name, a tag ID that names no live tag) is refused before any note changes; the notebook is checked and a tag added by name is found or made once, up front. */
export function applyBatch(
  services: BatchServices,
  ids: readonly string[],
  change: BatchChange,
): Promise<BatchResult> {
  const unique = [...new Set(ids)]
  const run = () => writeBatch(services, unique, change)
  const previous = turns.get(services.notes)
  const result = previous ? previous.then(run) : run()
  turns.set(
    services.notes,
    result.then(
      () => undefined,
      () => undefined,
    ),
  )
  return result
}

async function writeBatch(
  { notes, tags }: BatchServices,
  unique: readonly string[],
  change: BatchChange,
): Promise<BatchResult> {
  if (!BATCH_KINDS.has(change.kind)) throw new Error('E_BATCH_INVALID')
  if (change.kind === 'status' && !NOTE_STATUSES.includes(change.status)) {
    throw new Error('E_NOTE_STATUS_INVALID')
  }
  if (change.kind === 'status' && change.expected !== undefined) {
    const expected = change.expected
    if (!isRecord(expected)) throw new Error('E_BATCH_INVALID')
    for (const id of unique) {
      const entry = expected[id]
      if (
        !Object.hasOwn(expected, id) ||
        !entry ||
        !NOTE_STATUSES.includes(entry.status) ||
        (entry.statusHlc !== undefined && !isHlcText(entry.statusHlc))
      )
        throw new Error('E_BATCH_INVALID')
    }
  }
  let tagId: string | undefined
  if (change.kind === 'book' && unique.length > 0) await notes.checkBook(change.bookId)
  if (change.kind === 'addTag' && unique.length > 0) tagId = await tags.ensure(change.name)
  if (change.kind === 'putTag' || change.kind === 'removeTag') {
    if (!(await tags.list()).some((tag) => tag.id === change.tagId)) {
      throw new Error('E_TAG_NOT_FOUND')
    }
    tagId = change.tagId
  }
  const one = async (id: string) => {
    switch (change.kind) {
      case 'book':
        return notes.writeMeta(
          id,
          { bookId: change.bookId },
          { bookChecked: true, skipEqual: true },
        )
      case 'status':
        return notes.writeMeta(
          id,
          { status: change.status },
          { skipEqual: true, expected: change.expected?.[id] },
        )
      case 'pinned':
        return notes.writeMeta(id, { pinned: change.pinned }, { skipEqual: true })
      case 'addTag':
      case 'putTag':
      case 'removeTag':
        // Use the stored row. A cached document can have been trashed in another window.
        if (!(await notes.summaries([id])).length) throw new Error('E_NOTE_NOT_FOUND')
        return tags.setMembershipIfChanged(id, tagId!, change.kind !== 'removeTag')
      case 'trash':
        return notes.trash(id)
      case 'restore':
        return notes.restore(id)
      case 'purge':
        return notes.purge(id)
    }
  }
  const result: BatchResult = { changed: [], failed: [] }
  const clocks =
    change.kind === 'status' && change.expected ? new Map<string, StatusWrite>() : undefined
  for (const id of unique) {
    try {
      const stamp = await one(id)
      if (stamp === false) continue
      result.changed.push(id)
      if (typeof stamp === 'object') clocks?.set(id, stamp)
    } catch (error) {
      result.failed.push({ id, code: errorCode(error, 'E_BATCH_NOTE') })
    }
  }
  if (clocks) result.statusHlcs = Object.fromEntries(clocks)
  return result
}
