import { dbChanged } from './externalChanges'
import { historyChanged } from './historyChanges'
import * as Comlink from 'comlink'
import type { SaveProblem, StorageAdapter, TakenIn } from '../../core'
import { newNodeId } from '../../core/hlc'
import { splitTemplates } from '../../core/libraryLists'
import { connectCore, type Core } from './coreConnect'
import { invoke } from './ipc'
import type { LogEntry } from './log'
import { reportingWrites } from './mainWindows'
import { reportingNoteWrites } from './noteWrites'
import type { WireRelay } from './noteRelayWire'
import { memoryStorage } from './storage/memory'
import { tauriStorage, tauriWire } from './storage/tauri'
import { toWire, type WireStorage } from './storage/wire'

export type { Core } from './coreConnect'

/**
 * The storage this window uses: Tauri's, or in the UI tests' build alone
 * the in-memory one, which every build of the app leaves out.
 */
export const storage: StorageAdapter = DEVOT_UI_TEST ? memoryStorage : tauriStorage

/** The library's notes and templates, listed and split here rather than in the core worker (see useLibraryLists). */
export const listLibrary = async () => splitTemplates(await storage.listNotes())

const wire: WireStorage = DEVOT_UI_TEST ? toWire(memoryStorage) : tauriWire

const workers = new WeakMap<Core, Worker>()

const spawnWorker = () =>
  new Worker(new URL('./core.worker.ts', import.meta.url), { type: 'module' })
let prepared: (() => Worker) | undefined

/**
 * Load the worker script in parallel with the desktop window's locale and first render. It has no
 * storage connection until startCore takes it. A failed preload leaves normal startup and retry
 * in charge, and a window that never mounts releases the spare worker.
 */
export function prepareCoreWorker() {
  if (prepared) return
  let worker: Worker
  try {
    worker = spawnWorker()
  } catch {
    return
  }
  const take = () => {
    clearTimeout(timeout)
    worker.removeEventListener('error', discard)
    worker.removeEventListener('messageerror', discard)
    prepared = undefined
    return worker
  }
  const discard = () => take().terminate()
  const timeout = setTimeout(discard, 10_000)
  worker.addEventListener('error', discard)
  worker.addEventListener('messageerror', discard)
  prepared = take
}

export function stopCore(core: Core) {
  workers.get(core)?.terminate()
}

function logFromWorker(entry: LogEntry) {
  void invoke('log_write', { ...entry }).catch(() => {})
}

/**
 * Starts the core worker. `onSaveProblems` hears of every note whose changes
 * could not be saved yet, each time that list changes, before the reply of
 * the call that changed it (see SaveProblemsMessage); `onNoteWrites` hears of
 * the note writes storage completes (see reportingNoteWrites), saves included.
 * Rejects with a code when the worker does not load or the core does not
 * start (see connectCore); `onFailure` hears of a worker that fails later.
 * `windowed` carries what the core says to the other windows and takes in
 * from them (noteRelay.ts); a lean core, a note window's or a second main
 * window's, does less (see init). `onWrote` hears of each write to the library,
 * for the other main windows' lists (mainWindows.ts); `onAuthored` of the note
 * writes that changed agent_writes rows (see reportingNoteWrites).
 */
export async function startCore(
  onSaveProblems: (problems: SaveProblem[]) => void,
  onNoteWrites: (writes: ReadonlyMap<string, number>) => void = () => {},
  onFailure: (code: string) => void = () => {},
  windowed: {
    lean?: boolean
    relayAll?: boolean
    onWrote?: () => void
    onAuthored?: () => void
    onRelay?: (message: WireRelay) => void
    onTakenIn?: (change: TakenIn) => void
    /** Wraps the storage the core writes through, after the note writes are reported. */
    reporting?: (storage: WireStorage) => WireStorage
  } = {},
): Promise<Core> {
  const worker = prepared?.() ?? spawnWorker()
  const core = await connectCore(worker, {
    // A node ID of this start's own, never kept in the web view's storage:
    // another build of the app shares that, and two processes must never
    // stamp a write alike.
    start: (c) => {
      const reported = reportingNoteWrites(wire, onNoteWrites, windowed.onAuthored)
      const noted = windowed.reporting ? windowed.reporting(reported) : reported
      const served = windowed.onWrote
        ? reportingWrites(noted, windowed.onWrote, historyChanged)
        : noted
      return c.init(
        Comlink.proxy(served),
        newNodeId(),
        {
          lean: windowed.lean ?? false,
          relayAll: windowed.relayAll ?? false,
        },
        // The active catalog belongs to this window. Load the starter text only when
        // requested and never call back into the worker while it waits for the reply.
        Comlink.proxy(async () => (await import('./starterTemplates')).starterTemplates()),
      )
    },
    onSaveProblems,
    ...(windowed.onRelay ? { onRelay: windowed.onRelay } : {}),
    ...(windowed.onTakenIn ? { onTakenIn: windowed.onTakenIn } : {}),
    onPartialApiWrite: () => window.dispatchEvent(dbChanged(undefined, 'api')),
    onLog: logFromWorker,
    onFailure,
  })
  workers.set(core, worker)
  return core
}
