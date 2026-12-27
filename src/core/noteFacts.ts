// What the open note's Note Info summary and card count, read from its Markdown.
import type { TaskProgress } from './extract'
import { frontMatter } from './frontMatter'
import { frontMatterHead } from './frontMatterHead'
import { frontMatterView, type FrontMatterView } from './preview/frontMatterView'
import type { PreviewNote } from './preview/registry'

export interface NoteFacts {
  tasks: TaskProgress
  words: number
  frontMatter: FrontMatterView | null
}

export { noteTally, type NoteTally } from './noteTally'

/** `markdown` may be the whole note or only its `frontMatterHead`. */
export function noteFrontMatter(
  markdown: string,
  note: PreviewNote | undefined,
  untitled: string,
): FrontMatterView | null {
  const fenced = frontMatterHead(markdown)
  const yaml = fenced === null ? null : frontMatter(fenced)
  return yaml === null ? null : frontMatterView(yaml, note, untitled)
}
