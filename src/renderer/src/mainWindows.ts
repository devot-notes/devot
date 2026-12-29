// Several main windows (src-tauri/src/main_windows.rs): File > New Window opens another one. Each runs a
// core of its own on the one library; a note's text and title reach the other windows through the note
// relay (noteRelay.ts), and everything else a window writes (a status, a notebook, a tag, a note made
// or trashed) reaches their lists through `lists-changed`: a window that wrote tells Rust once its
// writes settle, Rust tells the other main windows, and each loads its lists and the notes it holds
// again as it does for a change another process made (externalChanges.ts).
import { libraryWrites } from '../../core/libraryChanges'
import { errorCode } from '../../core/errors'
import { invoke } from './ipc'
import { listenHere } from './windowEvents'
import type { WireStorage } from './storage/wire'

const EVENT = 'devot://lists-changed'
const TEST_CHANNEL = 'devot.test.listsChanged'

/** Runs `run` once, `ms` after the first call that finds nothing waiting; `flush` runs a waiting one at once and `cancel` clears any pending call. */
export function coalesced(
  run: () => void,
  ms: number,
): (() => void) & { flush(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  const fire = () => {
    clearTimeout(timer)
    timer = undefined
    run()
  }
  const call = () => {
    if (timer === undefined) timer = setTimeout(fire, ms)
  }
  return Object.assign(call, {
    flush() {
      if (timer !== undefined) fire()
    },
    cancel() {
      clearTimeout(timer)
      timer = undefined
    },
  })
}

/** Calls `onWrote` after each write that changes what the lists show; `storage` is otherwise as it was. */
export function reportingWrites(
  storage: WireStorage,
  onWrote: () => void,
  onHistory?: (notes?: readonly string[]) => void,
): WireStorage {
  return {
    ...storage,
    async putRevision(record) {
      await storage.putRevision(record)
      onHistory?.([record.noteId])
    },
    async deleteRevisions(noteId, ids) {
      await storage.deleteRevisions(noteId, ids)
      if (ids.length) onHistory?.([noteId])
    },
    async compactRevisions(ids, sweptAt) {
      await storage.compactRevisions(ids, sweptAt)
      if (ids.length) onHistory?.()
    },
    ...libraryWrites(storage, (change) => {
      if (change.operation !== 'putNoteDrawings') onWrote()
    }),
  }
}

export interface ListsLink {
  /** Tells the other main windows this one wrote to the library. */
  send(): void
  /** Resolves, with the way to stop, once the page hears the others; it never rejects. */
  listen(handler: () => void): Promise<() => void>
}

/**
 * The link of the main window `self`. The UI tests' build carries the news between the pages of one
 * browser through a BroadcastChannel, to every page but the sender, as Rust does.
 */
export function listsLink(self: string): ListsLink {
  if (DEVOT_UI_TEST) {
    let channel = new BroadcastChannel(TEST_CHANNEL)
    let closed = false
    const activeChannel = () => {
      if (closed) {
        channel = new BroadcastChannel(TEST_CHANNEL)
        closed = false
      }
      return channel
    }
    return {
      send: () => activeChannel().postMessage({ from: self }),
      listen(handler) {
        const current = activeChannel()
        const take = (event: MessageEvent<{ from: string }>) => {
          if (event.data.from !== self) handler()
        }
        current.addEventListener('message', take)
        return Promise.resolve(() => {
          current.removeEventListener('message', take)
          current.close()
          if (channel === current) closed = true
        })
      },
    }
  }
  return {
    send() {
      invoke('main_windows_changed').catch((e: unknown) =>
        console.warn('W_MAIN_WINDOWS_CHANGED_FAILED', errorCode(e)),
      )
    },
    listen: (handler) => {
      const listening = listenHere(EVENT, handler)
      return listening.ready.then(
        () => listening.stop,
        () => {
          console.warn('W_MAIN_WINDOWS_LISTEN_FAILED')
          return () => {}
        },
      )
    },
  }
}

/** File > New Window, or the palette's New Window. */
export const openMainWindow = () =>
  invoke('main_window_new').catch((e: unknown) => {
    console.warn('W_MAIN_WINDOW_OPEN_FAILED', errorCode(e))
  })
