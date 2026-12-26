import { TEMPLATES_BOOK_ID } from './books'
import type { BookRecord, NoteSummary, StorageAdapter } from './storage'

// Templates may carry the switch from a Devot that showed it as a plain
// notebook; it never counts.
export const allowedOf = (all: readonly BookRecord[]): Map<string, BookRecord> =>
  new Map(
    all
      .filter((b) => b.deletedAt === null && b.aiAccess === true && b.id !== TEMPLATES_BOOK_ID)
      .map((b) => [b.id, b]),
  )

// Re-enabling a notebook authorizes a new call only. Keep the original
// access and deletion clocks even when a notebook changes its name.
export function narrowAccess(books: Map<string, BookRecord>, all: readonly BookRecord[]) {
  const current = allowedOf(all)
  for (const [id, previous] of books) {
    const live = current.get(id)
    if (
      live &&
      live.aiAccessHlc === previous.aiAccessHlc &&
      live.deletedHlc === previous.deletedHlc
    ) {
      books.set(id, live)
    } else books.delete(id)
  }
}

// Search and body reads may straddle a move, trash or edit. Both callers
// cap their merged candidates below the storage summary batch limit.
export async function currentSources<T extends Pick<NoteSummary, 'id' | 'bookId' | 'bodyVersion'>>(
  storage: Pick<StorageAdapter, 'getSummaries' | 'listBooks'>,
  books: Map<string, BookRecord>,
  candidates: readonly T[],
) {
  if (!candidates.length) return []
  const current = new Map(
    (await storage.getSummaries(candidates.map((row) => row.id))).map((row) => [row.id, row]),
  )
  narrowAccess(books, await storage.listBooks())
  return candidates.filter((row): row is T & { bookId: string } => {
    const live = current.get(row.id)
    return (
      row.bookId !== null &&
      books.has(row.bookId) &&
      live?.bookId === row.bookId &&
      live.bodyVersion === row.bodyVersion
    )
  })
}
