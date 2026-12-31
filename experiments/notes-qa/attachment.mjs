import { asBlockAt } from '../../src/renderer/src/editor/attachContent.ts'
import { noteParser } from '../../src/renderer/src/editor/markdown.ts'
import { attachmentMarkdown, checkUpload } from '../../src/core/files.ts'

// One immutable, app-bundled specimen. Never resolve a Markdown URL to a
// path, fetch it, or feed arbitrary picked bytes to an image decoder.
const chart = {
  name: 'Weekly.png',
  id: '01940000-0000-7000-8000-000000000011',
  noteId: '01940000-0000-7000-8000-000000000001',
}
export const chartBytes = new Uint8Array(__WEEKLY_BYTES__)
const markdown = attachmentMarkdown(chart, checkUpload(chart, chartBytes))
export function acceptsChart(data) {
  return (
    data.length === chartBytes.length &&
    data.every((v, i) => chartBytes[i] === v) &&
    checkUpload(chart, data) === 'image/png'
  )
}
function chartAt(text, index) {
  const node = noteParser.parse(text).resolveInner(index + 1, 1)
  for (let n = node; n; n = n.parent)
    if (n.name === 'Image' && n.from === index && n.to === index + markdown.length) return true
  return false
}
export function chartOnPage(text) {
  // Nothing to parse on ordinary pages. Use the shipped Markdown dialect,
  // not a substring match inside code, front matter or a larger URL.
  if (!text.includes(markdown)) return false
  let found = false
  noteParser.parse(text).iterate({
    enter(n) {
      if (n.name === 'Image' && text.slice(n.from, n.to) === markdown) found = true
    },
  })
  return found
}
export function insertChart(buffer, offset, selection) {
  if (!buffer || buffer.length > 32768) return null
  const at = offset(selection.head)
  if (at !== offset(selection.anchor)) return null
  const text = asBlockAt(buffer, at, markdown)
  const expected = buffer.sliceString(0, at) + text + buffer.sliceString(at)
  if (!chartAt(expected, at + text.indexOf(markdown))) return null
  const chunks = text.split('\n')
  const end = {
    line: selection.head.line + chunks.length - 1,
    column: (chunks.length === 1 ? selection.head.column : 0) + chunks.at(-1).length,
  }
  return {
    edits: [{ range: { start: selection.head, end: selection.head }, text }],
    expected,
    selection: { anchor: end, head: end },
  }
}
