// Text a capture link brings (`devot://capture?…`, src-tauri/src/capture_link.rs): Rust holds it
// and tells this window, which takes it and adds it to what it holds, so nothing typed is lost and
// nothing is saved until the owner saves.
import { useEffect, useInsertionEffect, useRef } from 'react'
import { invoke } from '../ipc'
import { bridgeEvent } from '../windowEvents'
import { useStable } from '../stable'

export interface Prefill {
  readonly title: string
  readonly body: string
}

interface Fields {
  readonly title: string
  readonly body: string
}

const PREFILL = 'devot:quick-capture-prefill'
const TAURI_EVENT = 'devot://quick-capture-prefill'

const isPrefill = (value: unknown): value is Prefill =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Prefill).title === 'string' &&
  typeof (value as Prefill).body === 'string'

export function readPrefills(value: unknown): Prefill[] {
  if (!Array.isArray(value)) return []
  const prefills = value.filter(isPrefill).map(({ title, body }) => ({ title, body }))
  if (prefills.length !== value.length) console.warn('W_CAPTURE_LINK_INVALID')
  return prefills
}

const filled = (text: string) => text.trim() !== ''

/**
 * What the window holds once a capture link's text is added: an empty title takes the link's, and
 * the link's text (its title first when the window has another) goes after the body.
 */
export function withPrefill(current: Fields, prefill: Prefill): Fields {
  const keepsTitle = filled(current.title)
  const title = keepsTitle ? current.title : prefill.title
  const titleLine = keepsTitle && filled(prefill.title) && prefill.title !== current.title
  const added = [titleLine ? prefill.title : '', prefill.body].filter(filled).join('\n')
  if (!filled(added)) return { title, body: current.body }
  const body = filled(current.body) ? `${current.body.trimEnd()}\n\n${added}` : added
  return { title, body }
}

export async function takePrefills(): Promise<Prefill[]> {
  try {
    return readPrefills(await invoke<unknown>('quick_capture_prefill_take'))
  } catch {
    console.warn('W_CAPTURE_LINK_TAKE_FAILED')
    return []
  }
}

/** Drain the native inbox one read at a time. A read removes the links from
 * the inbox, so a reply during a save must stay here until we know whether
 * it belongs in the next capture (success) or the same draft (failure). */
export function usePrefills(apply: (prefills: Prefill[]) => void, paused: boolean) {
  const applyPrefills = useStable(apply)
  const pausedRef = useRef(paused)
  useInsertionEffect(() => {
    pausedRef.current = paused
  })

  const inbox = useRef<{ resume(): void; afterSave(): Promise<Prefill[]> }>(undefined)
  useEffect(() => {
    let stopped = false
    let requested = false
    let reading: Promise<void> | undefined
    const waiting: Prefill[] = []
    const needsRead = () => requested && !stopped
    const collect = async () => {
      requested = false
      const next = await takePrefills()
      waiting.push(...next)
    }
    const resume = () => {
      if (stopped || pausedRef.current || reading) return
      if (waiting.length) applyPrefills(waiting.splice(0))
      if (requested) {
        reading = collect().then(() => {
          reading = undefined
          resume()
        })
      }
    }
    const take = () => {
      requested = true
      resume()
    }
    inbox.current = {
      resume,
      async afterSave() {
        await reading
        // Read once even without an event: one can still be on its way.
        // An event during that read may mean another clip has arrived.
        requested = true
        while (needsRead()) await collect()
        return waiting.splice(0)
      },
    }
    const listening = bridgeEvent({ event: TAURI_EVENT, pageEvent: PREFILL, here: true }, take)
    // Listening first, then asking for what waits: no link is lost between.
    listening.ready
      .catch(() => console.warn('W_CAPTURE_LINK_LISTEN_FAILED'))
      .then(() => {
        if (!listening.stopped()) take()
      })
    return () => {
      stopped = true
      inbox.current = undefined
      listening.stop()
    }
  }, [applyPrefills])

  useEffect(() => {
    if (!paused) inbox.current?.resume()
  }, [paused])

  return useStable(() => inbox.current?.afterSave() ?? Promise.resolve([]))
}
