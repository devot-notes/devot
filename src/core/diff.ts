// Line diffs (Myers' O(ND) algorithm): how two versions of a note differ (`lineDiff`), and the edits a body write applies to its Yjs text (`textEdits`).

import { textDiff, type TextEdit } from './text'

export interface DiffLine {
  kind: 'same' | 'added' | 'removed'
  text: string
}

export interface SkippedLines {
  kind: 'skipped'
  count: number
}

export type DiffBlock = DiffLine | SkippedLines

/** Past this many differing lines the comparison shows the changed middle as removed, then added; it bounds the time and the memory (which grows with its square). */
const MAX_EDITS = 2000
/** Long texts get a smaller limit, so a comparison never holds up the worker for long. */
const MAX_WORK = 10_000_000

const lines = (text: string) => (text === '' ? [] : text.split('\n'))

/** The lines kept are a longest common subsequence unless the texts differ in more than MAX_EDITS lines. */
export function lineDiff(from: string, to: string): DiffLine[] {
  return tokenDiff(lines(from), lines(to))
}

/** Lines with their line feeds, so equal pieces are equal text wherever they stand. */
function pieces(text: string): string[] {
  const result: string[] = []
  let start = 0
  while (start < text.length) {
    const newline = text.indexOf('\n', start)
    const end = newline < 0 ? text.length : newline + 1
    result.push(text.slice(start, end))
    start = end
  }
  return result
}

/**
 * The edits that turn `from` into `to`, in `from`'s offsets, first to last: a replacement for each run of changed lines, trimmed to the characters
 * that differ (`textDiff`). Lines that stay are never rewritten, so a write keeps an edit another replica made to them; past the work bound (see
 * myers) the changed middle is one replacement.
 */
export function textEdits(from: string, to: string): TextEdit[] {
  const edits: TextEdit[] = []
  let at = 0
  let start = 0
  let removed = ''
  let added = ''
  const close = () => {
    if (removed === '' && added === '') return
    const diff = textDiff(removed, added)
    if (diff.remove > 0 || diff.insert !== '') {
      const begin = start + diff.index
      edits.push({ start: begin, end: begin + diff.remove, text: diff.insert })
    }
    removed = ''
    added = ''
  }
  const left = pieces(from)
  const right = pieces(to)
  let x = 0
  let y = 0
  for (const { kind, count } of tokenRuns(left, right)) {
    if (kind === 'same') {
      close()
      for (let i = 0; i < count; i++) at += left[x + i]!.length
      start = at
    } else if (kind === 'removed') {
      const text = left.slice(x, x + count).join('')
      removed += text
      at += text.length
    } else {
      added += right.slice(y, y + count).join('')
    }
    if (kind !== 'added') x += count
    if (kind !== 'removed') y += count
  }
  close()
  return edits
}

function tokenDiff(a: string[], b: string[]): DiffLine[] {
  const out: DiffLine[] = []
  let x = 0
  let y = 0
  for (const { kind, count } of tokenRuns(a, b)) {
    for (let i = 0; i < count; i++)
      out.push({ kind, text: kind === 'added' ? b[y + i]! : a[x + i]! })
    if (kind !== 'added') x += count
    if (kind !== 'removed') y += count
  }
  return out
}

// Body writes need only the boundaries of equal runs. Avoid a DiffLine object for
// every untouched line of a long note while keeping the exact same edit path.
interface Run {
  kind: DiffLine['kind']
  count: number
}

function tokenRuns(a: string[], b: string[]): Run[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }
  const runs: Run[] = []
  if (start) runs.push({ kind: 'same', count: start })
  const middle = endA > start && endB > start && myers(a.slice(start, endA), b.slice(start, endB))
  if (middle) runs.push(...middle)
  else {
    if (endA > start) runs.push({ kind: 'removed', count: endA - start })
    if (endB > start) runs.push({ kind: 'added', count: endB - start })
  }
  if (endA < a.length) runs.push({ kind: 'same', count: a.length - endA })
  return runs
}

/** Null past MAX_EDITS. */
function myers(a: string[], b: string[]): Run[] | null {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, MAX_EDITS, Math.max(100, Math.floor(MAX_WORK / (n + m))))
  const offset = max + 1
  // v[offset + k]: the furthest x reached on diagonal k (k = x - y).
  const v = new Int32Array(2 * max + 3)
  // trace[d]: the part of v (diagonals -d - 1 to d + 1) before step d.
  const trace: Int32Array[] = []
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
      let x = down ? v[offset + k + 1]! : v[offset + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(n, m, trace)
    }
  }
  return null
}

function backtrack(x: number, y: number, trace: Int32Array[]): Run[] {
  const out: Run[] = []
  const push = (kind: Run['kind'], count: number) => {
    const last = out.at(-1)
    if (last?.kind === kind) last.count += count
    else out.push({ kind, count })
  }
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const at = (k: number) => trace[d]![k + d + 1]!
    const k = x - y
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const prevX = at(prevK)
    const prevY = prevX - prevK
    const same = Math.min(x - prevX, y - prevY)
    if (same > 0) push('same', same)
    if (d === 0) break
    push(x - same === prevX ? 'added' : 'removed', 1)
    x = prevX
    y = prevY
  }
  return out.reverse()
}

export function foldUnchanged(diff: readonly DiffLine[], context = 3): DiffBlock[] {
  const out: DiffBlock[] = []
  let i = 0
  while (i < diff.length) {
    if (diff[i]!.kind !== 'same') {
      out.push(diff[i]!)
      i += 1
      continue
    }
    let end = i
    while (end < diff.length && diff[end]!.kind === 'same') end += 1
    const keepBefore = i === 0 ? 0 : context
    const keepAfter = end === diff.length ? 0 : context
    if (end - i - keepBefore - keepAfter > 1) {
      out.push(...diff.slice(i, i + keepBefore))
      out.push({ kind: 'skipped', count: end - i - keepBefore - keepAfter })
      out.push(...diff.slice(end - keepAfter, end))
    } else {
      out.push(...diff.slice(i, end))
    }
    i = end
  }
  return out
}

export interface TextSegment {
  kind: 'same' | 'added' | 'removed'
  text: string
}

const words = (text: string) => text.match(/\s+|[^\s]+/g) ?? []

/** textEdits with each replacement split further by words, so a changed word shows (and comes back) on its own, not with the rest of its line. */
function wordEdits(from: string, to: string): TextEdit[] {
  const out: TextEdit[] = []
  for (const edit of textEdits(from, to)) {
    let at = edit.start
    let current: TextEdit | undefined
    const close = () => {
      if (current) out.push(current)
      current = undefined
    }
    for (const piece of tokenDiff(words(from.slice(edit.start, edit.end)), words(edit.text))) {
      if (piece.kind === 'same') {
        close()
        at += piece.text.length
      } else if (piece.kind === 'removed') {
        current ??= { start: at, end: at, text: '' }
        current.end += piece.text.length
        at += piece.text.length
      } else {
        current ??= { start: at, end: at, text: '' }
        current.text += piece.text
      }
    }
    close()
  }
  return out
}

/** `to` as `from` changed into it: the runs kept, removed and added, in reading order, a removal before the text that replaced it (see wordEdits). */
export function inlineDiff(from: string, to: string): TextSegment[] {
  const out: TextSegment[] = []
  let at = 0
  for (const edit of wordEdits(from, to)) {
    if (edit.start > at) out.push({ kind: 'same', text: from.slice(at, edit.start) })
    if (edit.end > edit.start) out.push({ kind: 'removed', text: from.slice(edit.start, edit.end) })
    if (edit.text) out.push({ kind: 'added', text: edit.text })
    at = edit.end
  }
  if (at < from.length) out.push({ kind: 'same', text: from.slice(at) })
  return out
}

/** Characters (code points) `to` removed from `from` and added to it, counted by changed word (see wordEdits). */
export function charsChanged(from: string, to: string): number {
  const count = (text: string) => [...text].length
  return wordEdits(from, to).reduce(
    (sum, edit) => sum + count(from.slice(edit.start, edit.end)) + count(edit.text),
    0,
  )
}

const space = /\s/

/**
 * What puts back the text of `from` between `start` and `end` that `to` no longer has: an insertion in `to`'s offsets for each removed run it
 * overlaps (see inlineDiff), where that run stood (before any text that replaced it), first to last. A range that ends inside a word takes the whole
 * word, so a selection made by dragging never puts back a fragment; a word put back before the word that replaced it gets the space it had. Text `to`
 * still has is left alone, so none is doubled.
 */
export function passageInserts(
  from: string,
  to: string,
  start: number,
  end: number,
): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = []
  let shift = 0
  for (const edit of wordEdits(from, to)) {
    let a = Math.max(edit.start, start)
    let b = Math.min(edit.end, end)
    if (a < b) {
      while (a > edit.start && !space.test(from[a - 1]!) && !space.test(from[a]!)) a -= 1
      while (b < edit.end && !space.test(from[b - 1]!) && !space.test(from[b]!)) b += 1
      let text = from.slice(a, b)
      const spaced = space.test(from[edit.start - 1] ?? '') || space.test(from[edit.end] ?? '')
      if (
        b === edit.end &&
        edit.text !== '' &&
        spaced &&
        !space.test(text.at(-1)!) &&
        !space.test(edit.text[0]!)
      ) {
        text += ' '
      }
      out.push({ at: edit.start + shift, text })
    }
    shift += edit.text.length - (edit.end - edit.start)
  }
  return out
}
