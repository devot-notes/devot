import { useEffect, useRef } from 'react'
import type { NoteSummary } from '../../core'
import { errorCode } from '../../core/errors'
import { displayTitle, type CachedHeadline, type HeadlineLoader } from './headlines'
import { useStable } from './stable'

const BATCH = 200

/**
 * A drag of a selection can name notes far outside the visible rows. Read
 * those titles separately: scrolling should never evict and then re-request a
 * large selection, or render the visible rows on every offscreen answer.
 */
export function useDragTitle(
  load: HeadlineLoader | undefined,
  selection: readonly string[] | undefined,
  noteFor: (id: string) => NoteSummary | undefined,
  displayed: ReadonlyMap<string, string>,
) {
  const cache = useRef<{ load: HeadlineLoader; values: Map<string, CachedHeadline> } | undefined>(
    undefined,
  )
  const visible = useStable((id: string) => displayed.get(id))
  useEffect(() => {
    if (!load || !selection?.length) {
      cache.current = undefined
      return
    }
    const previous = cache.current?.load === load ? cache.current.values : undefined
    const values = new Map<string, CachedHeadline>()
    cache.current = { load, values }
    let stopped = false
    const read = async () => {
      const batch = new Map<string, number>()
      const flush = async () => {
        const result = await load([...batch.keys()])
        if (stopped) return
        for (const [id, at] of batch)
          values.set(id, { at, text: Object.hasOwn(result, id) ? result[id]! : '' })
        batch.clear()
      }
      for (const id of selection) {
        if (stopped) return
        const note = noteFor(id)
        if (!note || note.title) continue
        const known = previous?.get(id)
        if (known?.at === note.updatedAt) values.set(id, known)
        else {
          const shown = known ? undefined : visible(id)
          if (shown !== undefined) values.set(id, { at: note.updatedAt, text: shown })
          else batch.set(id, note.updatedAt)
        }
        if (batch.size === BATCH) await flush()
      }
      if (!stopped && batch.size) await flush()
    }
    void read().catch((e: unknown) => console.warn('W_HEADLINES_FAILED', errorCode(e)))
    return () => {
      stopped = true
    }
  }, [load, selection, noteFor, visible])
  return useStable((id: string) => {
    const note = noteFor(id)
    const known = cache.current?.load === load ? cache.current?.values.get(id) : undefined
    const title = known && known.at === note?.updatedAt ? known.text : undefined
    return displayTitle(note?.title ?? '', displayed.get(id) ?? title)
  })
}
