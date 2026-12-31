import { insertChart } from './attachment.mjs'
export { chartBytes, acceptsChart, chartOnPage } from './attachment.mjs'
import { formatter } from './format-action.mjs'
export { projectHints, hintLimit } from './write-hints.mjs'
export { formats } from './format-action.mjs'
import { commands, maxSource } from './source-actions.mjs'
import * as Y from 'yjs'
import { Text } from '@codemirror/state'
import { BODY } from '../../src/core/notes/body.ts'

// NSH emits old-buffer ranges rightmost first. On a large note there
// is no CodeMirror tree. Prove the complete new string before touching Yjs
// without splitting every line for a single multi-line indent or its undo.
function matchesBatch(before, after, ops) {
  let previous = 0
  let current = 0
  function unchanged(end) {
    while (previous < end) {
      const stop = Math.min(previous + 16384, end)
      if (!after.startsWith(before.slice(previous, stop), current)) return false
      current += stop - previous
      previous = stop
    }
    return true
  }
  for (let i = ops.length - 1; i >= 0; i--) {
    const { from, to, text } = ops[i]
    if (!unchanged(from) || !after.startsWith(text, current)) return false
    previous = to
    current += text.length
  }
  return unchanged(before.length) && current === after.length
}

export function documentFor(key, original, saved, seedId = __SYNTHETIC_CLIENT__) {
  const doc = new Y.Doc()
  // The LF-only synthetic fixture uses Devot's production seed client. Never author
  // new changes on that client. The replay test checks against seedState itself.
  // Author the one deterministic fixture insert directly in the new document.
  // Restore its independent writer before accepting any local or saved edit.
  // Never serialize and decode another full copy of this synthetic note.
  const writer = doc.clientID
  if (writer === seedId || original.includes('\r')) throw Error('Invalid synthetic seed')
  doc.clientID = seedId
  try {
    doc.getText(BODY).insert(0, original)
  } finally {
    doc.clientID = writer
  }
  const vector = Y.encodeStateVector(doc)
  const body = doc.getText(BODY)
  if (saved) {
    const record = JSON.parse(saved)
    if (
      record.key !== key ||
      record.version !== 1 ||
      !Array.isArray(record.update) ||
      record.update.length > 262144 ||
      !record.update.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    )
      throw Error('Invalid checkpoint')
    Y.applyUpdate(doc, Uint8Array.from(record.update))
    if (doc.store.pendingStructs || doc.store.pendingDs) throw Error('Incomplete checkpoint')
  }
  // Keep the last validated immutable string already held by the editor.
  let confirmed = body.toString()
  // Large notes use NSH search. They need position validation, but none
  // of the CodeMirror command paths consume a tree over the command cap.
  let buffer = confirmed.length <= maxSource ? Text.of(confirmed.split('\n')) : null
  const stride = 256
  const starts = [0]
  // Store offsets only, never substrings of an old document. Index once
  // at open, so the first distant keystroke does not scan every line.
  if (!buffer) {
    let at = 0
    for (let line = 1; ; line++) {
      const lf = confirmed.indexOf('\n', at)
      if (lf === -1) break
      at = lf + 1
      if (line % stride === 0) starts.push(at)
    }
  }
  // A newline edit can invalidate the suffix. Fill those gaps on demand.
  function sparseOffset(line, column) {
    const page = Math.min(Math.floor(line / stride), starts.length - 1)
    let at = starts[page]
    for (let i = page * stride; i < line; i++) {
      const lf = confirmed.indexOf('\n', at)
      if (lf === -1) throw Error('Invalid line')
      at = lf + 1
      if ((i + 1) % stride === 0) starts.push(at)
    }
    const end = confirmed.indexOf('\n', at)
    if (
      column > (end === -1 ? confirmed.length : end) - at ||
      /[\uDC00-\uDFFF]/.test(confirmed.charAt(at + column))
    )
      throw Error('Invalid column')
    return at + column
  }
  function offset({ line, column }) {
    if (!Number.isSafeInteger(line) || line < 0) throw Error('Invalid line')
    if (!Number.isSafeInteger(column) || column < 0) throw Error('Invalid column')
    if (!buffer) return sparseOffset(line, column)
    if (line >= buffer.lines) throw Error('Invalid line')
    const row = buffer.line(line + 1)
    if (column > row.length || /[\uDC00-\uDFFF]/.test(row.text.charAt(column)))
      throw Error('Invalid column')
    return row.from + column
  }
  const formatAction = formatter(offset, () => confirmed)
  return {
    offset,
    attach: (selection) => insertChart(buffer, offset, selection),
    actions: () => commands(buffer, offset),
    format: (selections, id) => formatAction.format(buffer, selections, id),
    prepareFormat: (selections) => formatAction.prepare(buffer, selections),
    // Share the immutable string already read after applying the checkpoint.
    // Keep value() as an independent Y.Text read for command and replay checks.
    currentText: () => confirmed,
    value: () => body.toString(),
    change({ edits, value }) {
      let limit = confirmed.length + 1
      let next = buffer
      const ops = edits.map(({ range, text }) => {
        const from = offset(range.start),
          to = offset(range.end)
        if (from > to || to >= limit || text.includes('\r') || /[\uD800-\uDFFF]/u.test(text))
          throw Error('Ambiguous edit')
        limit = from
        if (next) next = next.replace(from, to, Text.of(text.split('\n')))
        return { from, to, text }
      })
      // Compare every code unit, including unchanged prefix/suffix. A single
      // native edit need not flatten the entire CodeMirror tree for this.
      if (ops.length === 1) {
        const { from, to, text } = ops[0]
        if (
          value.length !== confirmed.length + text.length - (to - from) ||
          !value.startsWith(text, from) ||
          !value.startsWith(confirmed.slice(0, from)) ||
          !value.endsWith(confirmed.slice(to))
        )
          throw Error('Source mismatch')
      } else if (next ? next.toString() !== value : !matchesBatch(confirmed, value, ops))
        throw Error('Source mismatch')
      doc.transact(() => {
        for (const { from, to, text } of ops) {
          if (to > from) body.delete(from, to - from)
          if (text) body.insert(from, text)
        }
      }, 'editor')
      if (!buffer && edits.length === 1 && value.length > maxSource) {
        const { range, text } = edits[0]
        const first = Math.floor(range.start.line / stride) + 1
        if (range.start.line !== range.end.line || text.includes('\n')) {
          // Earlier lines stay valid. Re-index the suffix only if visited.
          starts.length = Math.min(first, starts.length)
        } else {
          const delta = value.length - confirmed.length
          if (delta) for (let i = first; i < starts.length; i++) starts[i] += delta
        }
      } else starts.length = 1
      buffer = value.length <= maxSource ? (next ?? Text.of(value.split('\n'))) : null
      confirmed = value
      // The validated edits arrived in descending old-buffer order.
      return limit
    },
    checkpoint() {
      const delta = Y.encodeStateAsUpdate(doc, vector)
      if (delta.length > 262144) throw Error('Checkpoint too large')
      return JSON.stringify({ key, version: 1, update: Array.from(delta) })
    },
  }
}

export { tableAction } from './table-action.mjs'

export { readingPage, touchesPage } from './page.mjs'

export { libraryNote, libraryNumber, createLibrary } from './library.mjs'

export { preview } from './library.mjs'
export { seedClient } from '../../src/core/notes/body.ts'
export { lineFeeds, trimWhitespace, wellFormed, charCount } from '../../src/core/text.ts'
export { MAX_BOOK_NAME_CHARS } from '../../src/core/books.ts'
export { cleanTagName } from '../../src/core/tags.ts'
export { clipTitle } from '../../src/core/noteLimits.ts'
export { foldText } from '../../src/core/search.ts'
export { raw as importSeed } from './find-cases.mjs'

export {
  currentHeading,
  shownHeadings,
  shownAncestor,
  matchingHeadings,
  headingPath,
} from '../../src/renderer/src/outline/headings.ts'

import { headingInput } from './heading-input.mjs'
import { outlineHeadings as parseHeadings } from '../../src/renderer/src/outline/headings.ts'
export function outlineHeadings(source) {
  const { text, lines } = headingInput(source)
  const headings = parseHeadings(text)
  if (lines) {
    // The parser returns fresh rows. Restore their 1-based document lines.
    for (const heading of headings) heading.line = lines[heading.line - 1]
  }
  return headings
}

// Keep Devot's Unicode matching semantics. A repeated heading label only
// needs one match per query, regardless of how many sections use it.
import { matchingHeadings as match } from '../../src/renderer/src/outline/headings.ts'
export function headingMatcher(rows) {
  let distinct
  return (query) => {
    if (distinct === undefined) {
      const labels = new Map()
      for (const row of rows) {
        labels.set(row.label, row)
        if (labels.size > rows.length / 2) break
      }
      distinct = labels.size > rows.length / 2 ? null : [...labels.values()]
    }
    if (!distinct) return match(rows, query)
    const accepted = new Set(match(distinct, query).map((i) => distinct[i].label))
    const indices = []
    for (let i = 0; i < rows.length; i++) if (accepted.has(rows[i].label)) indices.push(i)
    return indices
  }
}
