import { splitBlocks } from '../../src/core/preview/blocks.ts'
// Accept cuts only at Devot block boundaries. Keep a complete following
// line in view when looking ahead, so a partial line cannot cause a cut.
const target = 4096
const lookahead = target * 3
// Include the boundary itself. An insertion at exactly the end of a
// single-window note can change it into a paginated note.
export function touchesPage(start, firstEdit) {
  return firstEdit <= start + lookahead
}
export function readingPage(source, start) {
  if (start < 0 || start > source.length || !Number.isSafeInteger(start)) throw Error('Bad page')
  if (source.length - start <= lookahead)
    return { text: source.slice(start), next: null, blocked: false }
  const window = source.slice(start, start + lookahead)
  const end = window.lastIndexOf('\n')
  if (end > target) {
    const blocks = splitBlocks(window.slice(0, end + 1), target)
    if (blocks.length > 1) {
      const stop = blocks[1].offset
      if (stop > 0 && stop <= end)
        return { text: window.slice(0, stop), next: start + stop, blocked: false }
    }
  }
  return { text: '', next: null, blocked: true }
}
