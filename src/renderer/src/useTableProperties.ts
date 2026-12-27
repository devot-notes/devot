import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { NoteSummary } from '../../core'
import { errorCode } from '../../core/errors'
import type { Properties, PropertyValue } from '../../core/propertyTypes'
import { latestOnly } from './preview/latest'

export type PropertyLoader = (ids: string[]) => Promise<Record<string, Properties>>
export const PROPERTY_BATCH = 500
const EMPTY: Properties = {}

interface Cached {
  version: number
  properties: Properties
}
type Cache = ReadonlyMap<string, Cached>

/**
 * One read per group of 500 heads. Each publication can trigger a copy, type inference and a sort
 * of the list, so show the first group immediately, then publish at doubling intervals.
 */
export async function readTableBatches(
  load: PropertyLoader,
  notes: readonly NoteSummary[],
  signal: AbortSignal,
  publish: (entries: Cache) => void,
  previous: { unpublished?: Cache } = {},
) {
  let staged = new Map<string, Cached>()
  // Edits can arrive between IPC calls. Reuse the unreported work that is still current.
  const unpublished = previous.unpublished
  delete previous.unpublished
  const wanted = unpublished
    ? notes.filter(({ id, bodyVersion }) => {
        const cached = unpublished.get(id)
        if (cached?.version !== bodyVersion) return true
        staged.set(id, cached)
        return false
      })
    : notes
  let next = PROPERTY_BATCH
  try {
    for (let at = 0; at < wanted.length && !signal.aborted; at += PROPERTY_BATCH) {
      const batch = wanted.slice(at, at + PROPERTY_BATCH)
      const found = await load(batch.map((note) => note.id))
      for (const note of batch) {
        staged.set(note.id, { version: note.bodyVersion, properties: found[note.id] ?? EMPTY })
      }
      if (signal.aborted) return
      if (at + batch.length >= next) {
        publish(staged)
        staged = new Map()
        next *= 2
      }
    }
  } finally {
    // Preserve successful reads on failure so retry only requests the remaining heads.
    if (staged.size > 0) {
      if (signal.aborted) previous.unpublished = staged
      else publish(staged)
    }
  }
}

interface Request {
  notes: readonly NoteSummary[]
  signal: AbortSignal
  publish: (entries: Cache) => void
  failed: (error: unknown) => void
}

function tableReader(load: PropertyLoader) {
  const previous: { unpublished?: Cache } = {}
  return latestOnly(
    async ({ notes, signal, publish, failed }: Request) => {
      if (signal.aborted) return
      try {
        await readTableBatches(load, notes, signal, publish, previous)
      } catch (error) {
        if (!signal.aborted) failed(error)
      }
    },
    () => {},
  )
}

interface Edit {
  id: string
  version: number
  key: string
  value: PropertyValue
}

interface State {
  load: PropertyLoader | undefined
  cache: Cache
  edits: readonly Edit[]
}

const initial = (load: PropertyLoader | undefined): State => ({ load, cache: new Map(), edits: [] })

function finish(state: State, edit: Edit, ok: boolean): State {
  const at = state.edits.indexOf(edit)
  if (at < 0) return state
  const { id, key, version, value } = edit
  // On success an older pending write to this same key can no longer change the displayed value.
  const edits = state.edits.filter(
    (other, index) => index !== at && (!ok || index > at || other.id !== id || other.key !== key),
  )
  const own = state.cache.get(id)
  if (!ok || own?.version !== version) return { ...state, edits }
  const cache = new Map(state.cache)
  cache.set(id, { version, properties: { ...own.properties, [key]: value } })
  return { ...state, cache, edits }
}

export function useTableProperties(
  load: PropertyLoader | undefined,
  notes: readonly NoteSummary[],
) {
  const [state, setState] = useState(() => initial(load))
  if (state.load !== load) setState(initial(load))
  const latest = useRef(state.cache)
  useLayoutEffect(() => {
    latest.current = state.cache
  }, [state.cache])
  const [attempt, setAttempt] = useState(0)
  const [failure, setFailure] = useState<{
    load: PropertyLoader
    notes: readonly NoteSummary[]
    attempt: number
  }>()
  const failed =
    !!failure && failure.load === load && failure.notes === notes && failure.attempt === attempt
  if (failure && !failed) setFailure(undefined)

  const request = useMemo(() => load && tableReader(load), [load])
  useEffect(() => {
    if (!load || !request) return
    const wanted = notes.filter((n) => latest.current.get(n.id)?.version !== n.bodyVersion)
    const controller = new AbortController()
    request({
      notes: wanted,
      signal: controller.signal,
      publish: (batch) => {
        setState((was) => {
          if (was.load !== load) return was
          const cache = new Map(was.cache)
          for (const [id, entry] of batch) cache.set(id, entry)
          if (cache.size > notes.length * 2 + PROPERTY_BATCH) {
            const listed = new Set(notes.map((n) => n.id))
            for (const id of cache.keys()) if (!listed.has(id)) cache.delete(id)
          }
          return { ...was, cache }
        })
      },
      failed: (error) => {
        console.warn('W_TABLE_PROPERTIES_FAILED', errorCode(error))
        setFailure({ load, notes, attempt })
      },
    })
    return () => controller.abort()
  }, [load, request, notes, attempt])

  const ready = useCallback(
    (note: NoteSummary) => !load || state.cache.get(note.id)?.version === note.bodyVersion,
    [state.cache, load],
  )
  const loaded = useMemo(() => {
    let count = 0
    for (const note of notes) if (ready(note)) count++
    return count
  }, [notes, ready])

  const properties = useMemo(() => {
    const map = new Map<string, Properties>()
    for (const [id, entry] of state.cache) map.set(id, entry.properties)
    for (const { id, key, value, version } of state.edits) {
      if (state.cache.get(id)?.version !== version) continue
      map.set(id, { ...map.get(id), [key]: value })
    }
    return map
  }, [state.cache, state.edits])

  const patch = useCallback((note: NoteSummary, key: string, value: PropertyValue) => {
    const edit = { id: note.id, version: note.bodyVersion, key, value }
    setState((was) => ({ ...was, edits: [...was.edits, edit] }))
    return (ok: boolean) => setState((was) => finish(was, edit, ok))
  }, [])
  return { properties, patch, ready, loaded, failed, retry: () => setAttempt((n) => n + 1) }
}
