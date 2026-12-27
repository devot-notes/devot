/** An open code fence: its mark, how many marks open it, and how many quote markers hold it. */
export interface Fence {
  readonly mark: '`' | '~'
  readonly size: number
  readonly depth: number
}

const QUOTE_MARKER = / {0,3}>[ \t]?/y
const OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/s
const CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/

/**
 * Reads one line, without its line feed, with `fence` open before it, the CommonMark way: a
 * backtick fence's info string holds no backtick, a closing fence nothing but spaces after its
 * marks, and a quoted fence ends with its quote. `code` says whether the line belongs to a code
 * block, its fences included.
 */
export function readFence(
  line: string,
  fence: Fence | undefined,
): { fence: Fence | undefined; code: boolean } {
  // Consume spaces between quote markers once. A repeated optional
  // indent can otherwise backtrack over every partition on long quotes.
  let from = 0
  let depth = 0
  const limit = fence?.depth ?? line.length
  while (depth < limit) {
    QUOTE_MARKER.lastIndex = from
    if (!QUOTE_MARKER.test(line)) break
    from = QUOTE_MARKER.lastIndex
    depth++
  }
  const inner = line.slice(from)
  if (fence && depth === fence.depth) {
    const marks = CLOSING.exec(inner)?.[1]
    const closes = marks !== undefined && marks[0] === fence.mark && marks.length >= fence.size
    return { fence: closes ? undefined : fence, code: true }
  }
  const open = OPENING.exec(inner)
  if (!open) return { fence: undefined, code: false }
  const [, marks = '', info = ''] = open
  const mark = marks[0] === '~' ? '~' : '`'
  if (mark === '`' && info.includes('`')) return { fence: undefined, code: false }
  return { fence: { mark, size: marks.length, depth }, code: true }
}

export function sameFence(a: Fence | undefined, b: Fence | undefined): boolean {
  return a === b || (!!a && !!b && a.mark === b.mark && a.size === b.size && a.depth === b.depth)
}
