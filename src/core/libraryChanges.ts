import type { StorageAdapter } from './storage'

/** Both sides of the worker observe the same committed writes. Only the full note's
 * representation differs. Revision maintenance is local and does not change the library. */
type Writes<N> = Pick<
  StorageAdapter,
  | 'putNoteMeta'
  | 'purgeNote'
  | 'purgeNotes'
  | 'putFile'
  | 'copyFiles'
  | 'putBook'
  | 'putBooks'
  | 'seedWelcome'
  | 'putTag'
  | 'renameTag'
  | 'putSavedSearch'
  | 'putNoteTag'
  | 'putNoteDrawings'
  | 'markAgentWritesSeen'
> & { putNote(note: N): Promise<void> }

export interface LibraryChange {
  operation: keyof Writes<unknown>
  /** Undefined requires a full comparison. Empty means no Markdown changed. */
  mirrorNotes?: readonly string[]
}

export function libraryWrites<N extends { id: string }>(
  storage: Writes<N>,
  emit: (change: LibraryChange) => void,
): Writes<N> {
  const commit = async (write: Promise<void>, change: LibraryChange) => {
    await write
    emit(change)
  }
  return {
    putNote: (note) =>
      commit(storage.putNote(note), { operation: 'putNote', mirrorNotes: [note.id] }),
    putNoteMeta: (note) =>
      commit(storage.putNoteMeta(note), { operation: 'putNoteMeta', mirrorNotes: [note.id] }),
    putNoteTag: (link) =>
      commit(storage.putNoteTag(link), { operation: 'putNoteTag', mirrorNotes: [link.noteId] }),
    putNoteDrawings: (record) =>
      commit(storage.putNoteDrawings(record), { operation: 'putNoteDrawings', mirrorNotes: [] }),
    purgeNote: (...args) => commit(storage.purgeNote(...args), { operation: 'purgeNote' }),
    purgeNotes: (...args) => commit(storage.purgeNotes(...args), { operation: 'purgeNotes' }),
    putFile: (...args) => commit(storage.putFile(...args), { operation: 'putFile' }),
    copyFiles: (...args) => commit(storage.copyFiles(...args), { operation: 'copyFiles' }),
    putBook: (book) => commit(storage.putBook(book), { operation: 'putBook' }),
    putBooks: (books) => commit(storage.putBooks(books), { operation: 'putBooks' }),
    putTag: (tag) => commit(storage.putTag(tag), { operation: 'putTag' }),
    renameTag: (...args) => commit(storage.renameTag(...args), { operation: 'renameTag' }),
    putSavedSearch: (search) =>
      commit(storage.putSavedSearch(search), { operation: 'putSavedSearch' }),
    async seedWelcome(seed) {
      const seeded = await storage.seedWelcome(seed)
      if (seeded) emit({ operation: 'seedWelcome' })
      return seeded
    },
    async markAgentWritesSeen(...args) {
      const rows = await storage.markAgentWritesSeen(...args)
      if (rows > 0) emit({ operation: 'markAgentWritesSeen', mirrorNotes: [] })
      return rows
    },
  }
}
