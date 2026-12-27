import { useEffect, useRef, useState } from 'react'
import type { LinkGraphRequest } from '../../../core/notes/types'
import type { SemanticStatus } from '../../../core/semantic'
import type { Core } from '../core-client'
import { DB_CHANGED } from '../externalChanges'
import { unpackGraph } from './graphWire'

export async function readGraph(core: Core, options: LinkGraphRequest) {
  return unpackGraph(await core.linkGraph({ ...options, transferEdges: true }))
}

let nextOwner = 0

async function release(core: Core, owner: number) {
  try {
    await core.releaseGraphSnapshot?.(owner)
  } catch {
    // A window can shut the worker down before React unmounts the graph.
  }
}

/** Bind a worker snapshot to one visible lifetime, including hide/show on
 * the same inspector. Cleanup from another graph cannot release this one. */
export function useGraphOwner(core: Core | undefined) {
  const owner = useRef(0)
  useEffect(() => {
    if (!core) return
    const id = ++nextOwner
    owner.current = id
    return () => {
      void release(core, id)
    }
  }, [core])
  return owner
}

/** Keep one refresh running and at most one pending for a view. User changes
 * create a new reader immediately; late responses from the old one are ignored. */
export function graphReads<T>(
  read: (forceFresh: boolean) => Promise<T>,
  ready: (value: T) => void,
  failed: (error: unknown) => void,
) {
  let generation = 0
  let loading = false
  let pending = false
  const load = async (fresh: boolean) => {
    const token = ++generation
    loading = true
    pending = false
    let result: { value: T } | { error: unknown }
    try {
      result = { value: await read(fresh) }
    } catch (error) {
      result = { error }
    }
    if (token !== generation) return
    loading = false
    if (pending) {
      void load(true)
      return
    }
    if ('value' in result) ready(result.value)
    else failed(result.error)
  }
  return {
    start: () => {
      void load(false)
    },
    retry: () => {
      void load(true)
    },
    changed: () => {
      if (loading) pending = true
      else void load(true)
    },
    dispose: () => {
      generation++
    },
  }
}

const SEMANTIC_POLL_MS = 2000
const FIRST_STATUS_WAIT_MS = 180

/** Read links independently of optional semantic indexing. A fast initial
 * probe still lets us build the graph in one pass. A slow model cannot hold
 * the entire graph blank, and a disabled layer never waits for a probe. */
export function useGraphSemantic(core: Core | undefined, enabled: boolean) {
  const [status, setStatus] = useState<{ core: Core; state: SemanticStatus['state'] }>()
  if (status && status.core !== core) setStatus(undefined)
  useEffect(() => {
    if (!core) return
    let poll: number | undefined
    let wait: number | undefined
    let overdue = false
    const publish = (state: SemanticStatus['state']) => {
      window.clearTimeout(wait)
      overdue = false
      setStatus((previous) =>
        previous?.core === core && previous.state === state ? previous : { core, state },
      )
      if (state === 'starting' || state === 'indexing') {
        poll = window.setTimeout(check, SEMANTIC_POLL_MS)
      }
    }
    const reads = graphReads<SemanticStatus>(
      () => {
        window.clearTimeout(wait)
        overdue = false
        wait = window.setTimeout(() => {
          overdue = true
          setStatus((previous) => previous ?? { core, state: 'unavailable' })
        }, FIRST_STATUS_WAIT_MS)
        return core.semanticStatus()
      },
      (reply) => publish(reply.state),
      () => publish('unavailable'),
    )
    function check() {
      window.clearTimeout(poll)
      if (overdue) reads.retry()
      else reads.changed()
    }
    reads.start()
    window.addEventListener(DB_CHANGED, check)
    window.addEventListener('focus', check)
    return () => {
      reads.dispose()
      window.clearTimeout(wait)
      window.clearTimeout(poll)
      window.removeEventListener(DB_CHANGED, check)
      window.removeEventListener('focus', check)
    }
  }, [core])
  const state = status?.state ?? 'unknown'
  const available = state === 'ready' || state === 'indexing'
  const phase = enabled && (state === 'unknown' || available) ? state : 'off'
  return { available, phase }
}
