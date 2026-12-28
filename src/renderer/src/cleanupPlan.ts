import type { MembershipChange } from '../../core/libraryCleanup'
import type { LinkSource } from '../../core/notes/types'
import type { NoteSummary } from '../../core/storage'
import type { Core } from './core-client'

export interface Candidate {
  note: NoteSummary
  target?: string
}
export type Edit = { note: NoteSummary } & (
  | { source: LinkSource; destination: NoteSummary }
  | { membership: MembershipChange }
)

export function titleMatches(notes: NoteSummary[]) {
  const index = new Map<string, string[]>()
  for (const note of notes) {
    const key = note.title.trim().normalize().toLowerCase()
    if (!key) continue
    const group = index.get(key)
    if (group) group.push(note.id)
    else index.set(key, [note.id])
  }
  return [...index.values()].filter((group) => group.length > 1)
}

export async function previewLinks(
  core: Core,
  rows: Candidate[],
  destination: NoteSummary,
  scope?: readonly string[],
) {
  const edits: Edit[] = []
  const seen = new Set<string>()
  for (const { note, target } of rows) {
    if (!target || note.id === destination.id || seen.has(note.id)) continue
    const source = await core.missingLinkSource(note.id, target, scope)
    if (!source || source.bodyVersion !== note.bodyVersion || source.bookId !== note.bookId)
      continue
    seen.add(note.id)
    edits.push({ note, source, destination })
  }
  return edits
}

export async function runCleanup(
  core: Core,
  edits: Edit[],
  scope?: readonly string[],
  undo = false,
) {
  const changed: Edit[] = []
  const failed: string[] = []
  const books = scope && new Set(scope)
  for (const edit of edits) {
    const { note } = edit
    try {
      if (books && (!note.bookId || !books.has(note.bookId))) throw new Error('E_BATCH_INVALID')
      if ('membership' in edit) {
        const { membership } = edit
        const expected = await core.cleanupTag({
          ...membership,
          present: undo ? !membership.present : membership.present,
        })
        changed.push({ ...edit, membership: { ...membership, expected } })
      } else {
        const { source, destination } = edit
        if (undo) await core.undoGraphRepair(source, destination.id)
        else {
          const [live] = await core.noteSummaries([destination.id])
          if (
            !live ||
            live.bodyVersion !== destination.bodyVersion ||
            live.title !== destination.title ||
            live.bookId !== destination.bookId
          )
            throw new Error('E_GRAPH_LINK_CHANGED')
          await core.repairGraphLink(source, destination.id, scope)
        }
        changed.push(edit)
      }
    } catch {
      failed.push(note.id)
    }
  }
  return { changed, failed }
}
