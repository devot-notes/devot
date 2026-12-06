// Apart from frontMatter.ts so the main window finds the fence without loading the Markdown parser.
export const FRONT_MATTER_OPEN_LINE = /^---[ \t]*$/
export const FRONT_MATTER_CLOSE_LINE = /^(?:---|\.\.\.)[ \t]*$/
export const DOT_FRONT_MATTER = { type: 'yaml', fence: { open: '---', close: '...' } } as const

const OPEN = /^---[ \t]*(?:\r\n?|\n)/
const CLOSE = /(?:\r\n?|\n)(---|\.\.\.)[ \t]*(?=(\r\n?|\n)|(?![\s\S]))/g

export function frontMatterBoundary(markdown: string) {
  if (!OPEN.test(markdown)) return null
  CLOSE.lastIndex = 3
  const close = CLOSE.exec(markdown)
  if (!close) return null
  const end = CLOSE.lastIndex
  return { dots: close[1] === '...', end, bodyStart: end + (close[2]?.length ?? 0) }
}

/** The front matter fence and what it holds, so a long note is not parsed whole to find it. */
export function frontMatterHead(markdown: string): string | null {
  const bounds = frontMatterBoundary(markdown)
  return bounds ? markdown.slice(0, bounds.end) : null
}

export const frontMatterEnd = (markdown: string): number =>
  frontMatterBoundary(markdown)?.bodyStart ?? 0
