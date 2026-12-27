import { libraryWrites } from './libraryChanges'
import type { StorageAdapter } from './storage'

/** `storage`, calling `changed` after each write: the Markdown mirror and sync follow writes through it. `changed` hears the notes a write changed when it changed nothing else. */
export function observeWrites(
  storage: StorageAdapter,
  changed: (noteIds?: readonly string[]) => void,
): StorageAdapter {
  const semanticSearch = storage.semanticSearch?.bind(storage)
  const semanticStatus = storage.semanticStatus?.bind(storage)
  const semanticGraphEdges = storage.semanticGraphEdges?.bind(storage)
  const searchGraphNoteIds = storage.searchGraphNoteIds?.bind(storage)
  return {
    listNotes: (page) => storage.listNotes(page),
    getSummaries: (ids) => storage.getSummaries(ids),
    getNote: (id, options) => storage.getNote(id, options),
    openNote: (id) => storage.openNote(id),
    getBodies: (ids) => storage.getBodies(ids),
    getHeads: (ids, mode) => storage.getHeads(ids, mode),
    getTaskRows: (ids, filter, limit, term) => storage.getTaskRows(ids, filter, limit, term),
    searchNotes: (query, limit, offset) => storage.searchNotes(query, limit, offset),
    ...(semanticSearch ? { semanticSearch: (query) => semanticSearch(query) } : {}),
    ...(semanticStatus ? { semanticStatus: () => semanticStatus() } : {}),
    ...(semanticGraphEdges ? { semanticGraphEdges: (query) => semanticGraphEdges(query) } : {}),
    ...(searchGraphNoteIds
      ? { searchGraphNoteIds: (query, limit) => searchGraphNoteIds(query, limit) }
      : {}),
    listBacklinks: (id, excludeBookId, limit) => storage.listBacklinks(id, excludeBookId, limit),
    listLinkGraph: (excludeBookId, limit, selection) =>
      storage.listLinkGraph(excludeBookId, limit, selection),
    listTrash: () => storage.listTrash(),
    ...libraryWrites(storage, (change) => {
      if (change.operation !== 'markAgentWritesSeen') changed(change.mirrorNotes)
    }),
    listBooks: () => storage.listBooks(),
    isLiveBook: (id) => storage.isLiveBook(id),
    listTags: () => storage.listTags(),
    listSavedSearches: () => storage.listSavedSearches(),
    getNoteTag: (noteId, tagId) => storage.getNoteTag(noteId, tagId),
    getNoteDrawings: (noteId) => storage.getNoteDrawings(noteId),
    putRevision: (revision) => storage.putRevision(revision),
    listRevisions: (noteId) => storage.listRevisions(noteId),
    getRevision: (id) => storage.getRevision(id),
    deleteRevisions: (noteId, ids) => storage.deleteRevisions(noteId, ids),
    listCompactable: (from, to, page, limit) => storage.listCompactable(from, to, page, limit),
    compactRevisions: (ids, sweptAt) => storage.compactRevisions(ids, sweptAt),
    lastCompaction: () => storage.lastCompaction(),
    listActivity: (since) => storage.listActivity(since),
    listNoteActivity: (ids, since) => storage.listNoteActivity(ids, since),
    listAgentWrites: (limit) => storage.listAgentWrites(limit),
    authoredNotes: () => storage.authoredNotes(),
  }
}
