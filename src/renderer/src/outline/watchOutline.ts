import type { TextStore } from '../textStore'
import { currentHeading, outlineHeadings, sameHeadings, type OutlineHeading } from './headings'
import { hasTaskMarkers, taskOutline } from './taskOutline'

export interface OutlineReply {
  rows: OutlineHeading[] | null
  hasTasks: boolean
}

const PAUSE_MS = 150

/** One worker per visible long outline, with at most one full note in transit. */
export function watchOutline(
  text: TextStore,
  show: (headings: readonly OutlineHeading[]) => void,
  { tasks = false, taskHint }: { tasks?: boolean; taskHint?: (available: boolean) => void } = {},
) {
  // Locating tasks and counting indented ones can require a Markdown block parse.
  const background = (source: string) =>
    source.length >= 64 * 1024 || (source.length >= 12 * 1024 && (tasks || source.includes('[')))
  let shown: { source: string; headings: readonly OutlineHeading[] } | undefined
  let jump:
    | { source: string; key: string; section: string | undefined; go: (line: number) => void }
    | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let worker: Worker | undefined
  let sent: string | undefined
  let received: OutlineHeading[] | undefined
  let supported = typeof Worker === 'function'

  function stop() {
    worker?.terminate()
    worker = undefined
    sent = undefined
    received = undefined
  }

  function publish(source: string, headings: readonly OutlineHeading[], hasTasks?: boolean) {
    if (shown?.source !== source)
      taskHint?.(hasTasks ?? (tasks ? headings.length > 0 : hasTaskMarkers(source)))
    if (shown?.headings !== headings && (!shown || !sameHeadings(shown.headings, headings))) {
      shown = { source, headings }
      show(headings)
    } else if (shown) shown.source = source
    const target = jump
    jump = undefined
    if (target?.source === source) {
      const row = headings.find((heading) => heading.key === target.key)
      if (row && target.section === row.task?.section) target.go(row.line)
    }
  }

  function start() {
    const port = new Worker(new URL('./outline.worker.ts', import.meta.url), { type: 'module' })
    port.onmessage = ({ data }: MessageEvent<OutlineReply>) => {
      if (worker !== port || sent === undefined) return
      const source = sent
      sent = undefined
      // Keep even an obsolete reply: the next one may be an unchanged marker.
      if (data.rows) received = data.rows
      if (source === text.get() && received) publish(source, received, data.hasTasks)
      else if (timer === undefined) scan()
    }
    port.onerror = port.onmessageerror = () => {
      if (worker !== port) return
      supported = false
      stop()
      scan()
    }
    return port
  }

  function scan() {
    clearTimeout(timer)
    timer = undefined
    if (sent !== undefined) return
    const source = text.get()
    if (source === shown?.source) return publish(source, shown.headings)
    if (supported && background(source)) {
      try {
        worker ??= start()
        sent = source
        worker.postMessage(tasks ? { tasks: source } : source)
        return
      } catch {
        supported = false
      }
    }
    stop()
    publish(source, tasks ? taskOutline(source) : outlineHeadings(source))
  }

  const unsubscribe = text.subscribe(() => {
    if (!worker && !background(shown?.source ?? '')) return scan()
    clearTimeout(timer)
    timer = setTimeout(scan, PAUSE_MS)
  })
  scan()
  return {
    jump(line: number, go: (line: number) => void) {
      if (!shown) return
      const source = text.get()
      if (source === shown.source) return go(line)
      // Resolve a click against the latest scan. Typing again cancels the pending jump.
      const heading = shown.headings[currentHeading(shown.headings, line)]
      if (heading?.line !== line) return
      jump = { source, key: heading.key, section: heading.task?.section, go }
      scan()
    },
    close() {
      unsubscribe()
      clearTimeout(timer)
      stop()
    },
  }
}
