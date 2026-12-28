import { clipTitle, overBytes, MAX_BODY_BYTES } from '../../../core/noteLimits'
import type { NoteSummary } from '../../../core/storage'
export type Page = 'today' | 'inbox' | 'recent' | 'revisit' | 'files'
export interface FileRow {
  id: string
  name: string
  size: number
  mime: string
  noteId: string
}
export function deskNotes<T extends Pick<NoteSummary, 'id' | 'bookId' | 'updatedAt'>>(
  notes: readonly T[],
  scope: readonly string[] | undefined,
  page: Page,
) {
  const allowed = scope && new Set(scope)
  return notes
    .filter((n) =>
      allowed ? n.bookId !== null && allowed.has(n.bookId) : page !== 'inbox' || n.bookId === null,
    )
    .sort((a, b) => (page === 'revisit' ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt))
}

export async function duplicates(
  files: Pick<FileRow, 'id' | 'size'>[],
  digest: (id: string) => Promise<string>,
  cancelled: () => boolean,
) {
  const sizes = new Map<number, number>()
  for (const file of files) sizes.set(file.size, (sizes.get(file.size) ?? 0) + 1)
  const byHash = new Map<string, string[]>()
  for (const { id, size } of files) {
    if (cancelled()) return []
    if (sizes.get(size) === 1) continue
    const hash = await digest(id)
    const group = byHash.get(hash) ?? []
    group.push(id)
    byHash.set(hash, group)
  }
  return [...byHash.values()].filter((group) => group.length > 1).flat()
}

export function captureParts(draft: string): [string, string] {
  const at = draft.indexOf('\n')
  const title = at === -1 ? draft : draft.slice(0, at)
  const long = clipTitle(title) !== title
  const body = long ? draft : at === -1 ? '' : draft.slice(at + 1)
  if (overBytes(body, MAX_BODY_BYTES)) throw new Error('E_BODY_TOO_LARGE')
  return [long ? '' : title, body]
}
