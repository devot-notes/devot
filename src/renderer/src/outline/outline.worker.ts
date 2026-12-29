import { outlineHeadings, sameHeadings, type OutlineHeading } from './headings'
import type { OutlineReply } from './watchOutline'
import { hasTaskMarkers, taskOutline } from './taskOutline'

let previous: OutlineHeading[] | undefined
self.addEventListener('message', ({ data }: MessageEvent<string | { tasks: string }>) => {
  const next = typeof data === 'string' ? outlineHeadings(data) : taskOutline(data.tasks)
  // A body-only edit need not send thousands of headings back through structured clone.
  const hasTasks = typeof data === 'string' ? hasTaskMarkers(data) : next.length > 0
  const rows = previous && sameHeadings(previous, next) ? null : next
  if (rows) previous = rows
  self.postMessage({ rows, hasTasks } satisfies OutlineReply)
})
