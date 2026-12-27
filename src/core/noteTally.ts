import { taskProgress, type TaskProgress } from './extract'
import { noteCounts, type NoteCounts } from './noteCounts'

/** What the whole note is counted for, once per pause: the footer's counts and Note Info's. */
export interface NoteTally extends NoteCounts {
  readonly tasks: TaskProgress
}

export function noteTally(markdown: string): NoteTally {
  return { ...noteCounts(markdown), tasks: taskProgress(markdown) }
}
