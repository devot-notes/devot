// Changes other processes make to the database while Devot runs, such as a
// note an outside writer creates. Rust notices them (src-tauri/src/watch.rs) and
// sends `devot://db-changed`; the page re-sends it as a window event, which
// the UI tests can send too, merges the changes into the notes the core holds
// and reloads its lists (app/useExternalMerge.ts). A write that knows the only
// notes it changed (an HTTP API append, say) names them, and only their rows
// are read again.
import { useEffect, useInsertionEffect, useRef } from 'react'
import { MAX_BODY_IDS } from '../../core/storage'
import type { SyncMerge } from '../../core/sync/engine'
import { historyChanged } from './historyChanges'
import { invoke } from './ipc'
import { followLibraryRevision } from './libraryRevision'
import { bridgeEvent } from './windowEvents'

export const DB_CHANGED = 'devot:db-changed'
/**
 * Sent each time the app has reloaded its lists, whatever changed the notes,
 * and when a note window's save or title reaches the core. Its `detail` lists
 * the IDs of the notes that changed; with none (null), any may have.
 */
export const NOTES_LOADED = 'devot:notes-loaded'

/** A DB_CHANGED event; `notes` names the notes a write changed when it changed nothing else. */
export interface LibraryInvalidation {
  origin: 'outside' | 'peer' | 'sync' | 'api' | 'mirror' | 'recovery' | 'graph'
  notes?: readonly string[]
  merges?: readonly SyncMerge[]
}

export const dbChanged = (
  notes?: readonly string[],
  origin: LibraryInvalidation['origin'] = 'outside',
  merges?: readonly SyncMerge[],
) =>
  new CustomEvent<LibraryInvalidation>(DB_CHANGED, {
    detail: { origin, ...(notes ? { notes } : {}), ...(merges?.length ? { merges } : {}) },
  })

export const notesLoaded = (notes?: readonly string[]) =>
  new CustomEvent(NOTES_LOADED, notes ? { detail: notes } : undefined)

/** What the changes heard since the last reload touched: some notes alone, or anything. */
export type ChangeScope = ReadonlySet<string> | 'all'

/** `detail` is a DB_CHANGED event's. */
export function widened(scope: ChangeScope | undefined, detail: unknown): ChangeScope {
  if (scope === 'all') return scope
  const notes: unknown =
    typeof detail === 'object' && detail !== null && 'notes' in detail ? detail.notes : undefined
  if (!Array.isArray(notes) || notes.length > MAX_BODY_IDS) return 'all'
  const merged = new Set(scope)
  for (const id of notes) {
    if (typeof id !== 'string' || !id) return 'all'
    merged.add(id)
    if (merged.size > MAX_BODY_IDS) return 'all'
  }
  return merged
}

/** Whether a NOTES_LOADED event may concern any of `ids`. */
export function loadedAny(event: Event, ids: readonly string[]): boolean {
  const named = (event as CustomEvent<unknown>).detail
  return !Array.isArray(named) || named.some((id) => ids.includes(id as string))
}

// Keep only the latest pre-merge version per note, bounded even if the window never opens it.
function rememberMerge(kept: Map<string, string>, id: string, version: string) {
  kept.delete(id)
  kept.set(id, version)
  if (kept.size > MAX_BODY_IDS) kept.delete(kept.keys().next().value!)
}

export function rememberMerges(
  kept: Map<string, string>,
  merges: ReadonlyMap<string, string>,
  unread?: ReadonlySet<string>,
) {
  for (const [id, version] of merges) {
    // A newer merge supersedes the old notice even while its stored body is unavailable.
    if (unread?.has(id)) kept.delete(id)
    else rememberMerge(kept, id, version)
  }
}

function incomingMerges(kept: Map<string, string>, detail: unknown) {
  if (
    !detail ||
    typeof detail !== 'object' ||
    !('origin' in detail) ||
    detail.origin !== 'sync' ||
    !('merges' in detail) ||
    !Array.isArray(detail.merges)
  )
    return
  for (const merge of detail.merges as unknown[]) {
    if (
      !merge ||
      typeof merge !== 'object' ||
      !('noteId' in merge) ||
      typeof merge.noteId !== 'string' ||
      !merge.noteId ||
      !('revisionId' in merge) ||
      typeof merge.revisionId !== 'string' ||
      !merge.revisionId
    )
      continue
    rememberMerge(kept, merge.noteId, merge.revisionId)
  }
}

/** A reload may return IDs of held notes whose merge reviews must wait for another read. */
export function useExternalChanges(
  onChange:
    | ((
        notes: readonly string[] | undefined,
        merges: ReadonlyMap<string, string>,
      ) => Promise<void | ReadonlySet<string>>)
    | undefined,
) {
  const latest = useRef(onChange)
  const missed = useRef(false)
  useInsertionEffect(() => {
    latest.current = onChange
  })
  useEffect(() => {
    if (onChange && missed.current) {
      missed.current = false
      window.dispatchEvent(dbChanged(undefined, 'recovery'))
    }
  }, [onChange])

  useEffect(() => {
    // Changes that arrive during a reload get one more reload after it, over all of them.
    let running = false
    let stopped = false
    let pending: ChangeScope | undefined
    let reviews = new Map<string, string>()
    let retry: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    const delays = [250, 1000, 4000]
    const retryLater = (batch: Map<string, string>) => {
      // A partial merge may already have advanced held notes. Recover the entire list,
      // even if a narrower event arrived during the failed read.
      pending = 'all'
      rememberMerges(batch, reviews)
      reviews = batch
      const delay = delays[failures++]
      if (delay !== undefined) {
        retry = setTimeout(() => {
          retry = undefined
          void start()
        }, delay)
      }
    }
    const start = async () => {
      if (stopped || running || !pending || retry !== undefined) return
      const run = latest.current
      if (!run) {
        missed.current = true
        return
      }
      const scope = pending
      const batch = reviews
      reviews = new Map()
      pending = undefined
      running = true
      try {
        const notes = scope === 'all' ? undefined : [...scope]
        const unread = await run(notes, batch)
        if (stopped) return
        historyChanged(notes)
        // Keep only reviews whose note could not be read. Others may already be dismissed.
        if (unread && unread.size) {
          const waiting = new Map([...batch].filter(([id]) => unread.has(id)))
          if (waiting.size) {
            retryLater(waiting)
            return
          }
        }
        failures = 0
      } catch {
        if (stopped) return
        console.warn('W_EXTERNAL_RELOAD_FAILED')
        retryLater(batch)
        return
      } finally {
        running = false
      }
      void start()
    }
    const reload = (detail: unknown) => {
      incomingMerges(reviews, detail)
      pending = widened(pending, detail)
      void start()
    }
    const resume = () => {
      if (!pending || running || retry !== undefined) return
      failures = 0
      void start()
    }
    window.addEventListener('focus', resume)
    // Rust sends the event to each main window in turn, with no payload: any note may have changed.
    const bridge = bridgeEvent(
      {
        event: 'devot://db-changed',
        pageEvent: DB_CHANGED,
        here: true,
        failed: () => console.warn('W_EXTERNAL_LISTEN_FAILED'),
      },
      reload,
    )
    const stopSampling = DEVOT_UI_TEST
      ? undefined
      : followLibraryRevision(
          () => invoke<string>('library_revision'),
          () => window.dispatchEvent(dbChanged(undefined, 'recovery')),
        )
    return () => {
      stopSampling?.()
      stopped = true
      clearTimeout(retry)
      window.removeEventListener('focus', resume)
      bridge.stop()
    }
  }, [])
}
