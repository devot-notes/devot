// Fuzzy matching for quick pickers (the command palette): the query's letters must appear in the text in order, not necessarily together. Matches at word starts and
// in runs score higher, so "nb" finds "New Book" before "unbox". Case and accents are ignored; spaces in the query are skipped.

export interface FuzzyMatch {
  score: number
  ranges: [number, number][]
}

const MAX_TEXT = 256
const MAX_QUERY = 64

const MATCH = 16
const FIRST = 12
const BOUNDARY = 10
const CAMEL = 8
const CONSECUTIVE = 12
const GAP_OPEN = 3
const LEADING_MAX = 8
const NONE = -Infinity

function fold(char: string): string {
  return char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

const WORD = /[\p{L}\p{N}]/u
const UPPER = /\p{Lu}/u
const LOWER = /\p{Ll}/u

function bonus(chars: string[], j: number): number {
  if (j === 0) return FIRST
  const prev = chars[j - 1] ?? ''
  const cur = chars[j] ?? ''
  if (!WORD.test(prev) && WORD.test(cur)) return BOUNDARY
  if (LOWER.test(prev) && UPPER.test(cur)) return CAMEL
  return 0
}

/** The best match is found by dynamic programming: each query letter goes where the total score is highest. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const needle = Array.from(query.replace(/\s+/g, '')).slice(0, MAX_QUERY).map(fold)
  if (needle.length === 0) return { score: 0, ranges: [] }
  const chars = Array.from(text).slice(0, MAX_TEXT)
  const folded = chars.map(fold)
  const n = chars.length
  const m = needle.length
  if (m > n) return null
  let at = 0
  for (const c of folded) if (c === needle[at] && ++at === m) break
  if (at < m) return null

  const bonuses = chars.map((_, j) => bonus(chars, j))
  // back[i][j]: where letter i - 1 went when letter i is at j.
  const back: Int32Array[] = []
  let prev = new Float64Array(n).fill(NONE)
  for (let j = 0; j < n; j++) {
    if (folded[j] === needle[0]) prev[j] = MATCH + bonuses[j]! - Math.min(j, LEADING_MAX)
  }
  for (let i = 1; i < m; i++) {
    const cur = new Float64Array(n).fill(NONE)
    const from = new Int32Array(n).fill(-1)
    // The best `prev[k] + k` for k <= j - 2: a gap costs one point a character.
    let bestGap = NONE
    let bestGapAt = -1
    for (let j = 1; j < n; j++) {
      const k = j - 2
      if (k >= 0 && prev[k]! + k > bestGap) {
        bestGap = prev[k]! + k
        bestGapAt = k
      }
      if (folded[j] !== needle[i]) continue
      const run = prev[j - 1]! + CONSECUTIVE
      const gap = bestGap - GAP_OPEN - (j - 2)
      const base = Math.max(run, gap)
      if (base === NONE) continue
      cur[j] = MATCH + bonuses[j]! + base
      from[j] = run >= gap ? j - 1 : bestGapAt
    }
    back.push(from)
    prev = cur
  }

  let end = -1
  let score = NONE
  for (let j = 0; j < n; j++) {
    if (prev[j]! > score) {
      score = prev[j]!
      end = j
    }
  }
  if (end < 0) return null
  const positions = [end]
  for (let i = m - 2; i >= 0; i--) positions.unshift(back[i]![positions[0]!]!)

  // Character positions to code unit ranges, joining neighbours.
  const offsets: number[] = []
  let offset = 0
  for (const c of chars) {
    offsets.push(offset)
    offset += c.length
  }
  const ranges: [number, number][] = []
  for (const p of positions) {
    const from = offsets[p]!
    const to = from + chars[p]!.length
    const last = ranges.at(-1)
    if (last && last[1] === from) last[1] = to
    else ranges.push([from, to])
  }
  return { score, ranges }
}

export interface Ranked<T> extends FuzzyMatch {
  item: T
}

/** On a tie the shorter text, then the given order. An empty query keeps every item in the given order. */
export function fuzzyRank<T>(query: string, items: readonly T[], text: (item: T) => string) {
  const ranked: (Ranked<T> & { index: number; length: number })[] = []
  items.forEach((item, index) => {
    const label = text(item)
    const match = fuzzyMatch(query, label)
    if (match) ranked.push({ item, index, length: label.length, ...match })
  })
  if (query.trim() !== '') {
    ranked.sort((a, b) => b.score - a.score || a.length - b.length || a.index - b.index)
  }
  return ranked.map(({ item, score, ranges }): Ranked<T> => ({ item, score, ranges }))
}

// Reuse the normalized characters for one immutable snapshot. A code is the
// folded character's ID plus four low bits for the original word boundary bonus.
// IDs, including multi-codepoint folds, are local to the snapshot.
function prepare(labels: readonly string[]) {
  const ids = new Map<string, number>()
  type SymbolInfo = { id: number; word: boolean; lower: boolean; upper: boolean }
  const ascii: SymbolInfo[] = []
  const alphabet = new Map<number, SymbolInfo>()
  const offsets = new Uint32Array(labels.length + 1)
  const codes = new Uint32Array(labels.reduce((n, s) => n + Math.min(MAX_TEXT, s.length), 0))
  let at = 0
  for (let i = 0; i < labels.length; i++) {
    let prev
    const start = at
    const label = labels[i]!
    for (let j = 0; j < label.length;) {
      const point = label.codePointAt(j)!
      j += point > 0xffff ? 2 : 1
      let symbol = point < 128 ? ascii[point] : alphabet.get(point)
      if (!symbol) {
        const char = String.fromCodePoint(point)
        const key = fold(char)
        const id = ids.get(key) ?? (ids.size + 1) * 16
        ids.set(key, id)
        symbol = { id, word: WORD.test(char), lower: LOWER.test(char), upper: UPPER.test(char) }
        if (point < 128) ascii[point] = symbol
        else alphabet.set(point, symbol)
      }
      const extra = !prev
        ? FIRST
        : !prev.word && symbol.word
          ? BOUNDARY
          : prev.lower && symbol.upper
            ? CAMEL
            : 0
      codes[at++] = symbol.id + extra
      prev = symbol
      if (at - start === MAX_TEXT) break
    }
    offsets[i + 1] = at
  }
  return { codes, offsets, ids }
}

// Score only, with two scratch rows shared by all candidates. Recover the
// highlighter's path with fuzzyMatch only for the small set the user sees.
function scorer(codes: Uint32Array, needle: readonly number[]) {
  let prev = new Float64Array(MAX_TEXT)
  let cur = new Float64Array(MAX_TEXT)
  return (start: number, end: number) => {
    const n = end - start
    if (needle.length > n) return NONE
    if (needle.length === 1) {
      let best = NONE
      for (let i = start; i < end; i++) {
        const code = codes[i]!
        if ((code & ~15) !== needle[0]) continue
        if (i === start) return MATCH + FIRST
        const leading = Math.min(i - start, LEADING_MAX)
        best = Math.max(best, MATCH + (code & 15) - leading)
      }
      return best
    }
    let found = 0
    for (let i = start; i < end; i++) {
      if ((codes[i]! & ~15) === needle[found] && ++found === needle.length) break
    }
    if (found < needle.length) return NONE
    let best = NONE
    for (let j = 0; j < n; j++) {
      const code = codes[start + j]!
      const value =
        (code & ~15) === needle[0] ? MATCH + (code & 15) - Math.min(j, LEADING_MAX) : NONE
      prev[j] = value
      if (value > best) best = value
    }
    for (let i = 1; i < needle.length; i++) {
      let bestGap = NONE
      best = NONE
      cur[i - 1] = NONE
      for (let j = i; j < n; j++) {
        if (j > i) bestGap = Math.max(bestGap, prev[j - 2]! + j - 2)
        const code = codes[start + j]!
        const value =
          (code & ~15) === needle[i]
            ? MATCH +
              (code & 15) +
              Math.max(prev[j - 1]! + CONSECUTIVE, bestGap - GAP_OPEN - (j - 2))
            : NONE
        cur[j] = value
        if (value > best) best = value
      }
      const swap = prev
      prev = cur
      cur = swap
    }
    return best
  }
}

/** A lazy picker for repeated bounded queries on one fixed set of labels. */
export function createFuzzyPicker<T>(items: readonly T[], text: (item: T) => string) {
  let index: (ReturnType<typeof prepare> & { labels: string[] }) | undefined
  return (query: string, limit: number): Ranked<T>[] => {
    if (limit <= 0) return []
    if (!query.trim()) return items.slice(0, limit).map((item) => ({ item, score: 0, ranges: [] }))
    if (limit > 256 || items.length < 128) return fuzzyRank(query, items, text).slice(0, limit)
    if (!index) {
      const labels = items.map(text)
      index = { labels, ...prepare(labels) }
    }
    const { labels, ids, codes, offsets } = index
    const needle = Array.from(query.replace(/\s+/g, ''))
      .slice(0, MAX_QUERY)
      .map((c) => ids.get(fold(c)) ?? 0)
    if (needle.includes(0)) return []
    const scoreOf = scorer(codes, needle)
    const top: { index: number; score: number; length: number }[] = []
    for (let i = 0; i < items.length; i++) {
      const score = scoreOf(offsets[i]!, offsets[i + 1]!)
      if (score === NONE) continue
      const length = labels[i]!.length
      const last = top.at(-1)
      if (
        top.length >= limit &&
        last &&
        (last.score > score || (last.score === score && last.length <= length))
      )
        continue
      let low = 0
      let high = top.length
      while (low < high) {
        const mid = (low + high) >>> 1
        const other = top[mid]!
        if (other.score > score || (other.score === score && other.length <= length)) low = mid + 1
        else high = mid
      }
      top.splice(low, 0, { index: i, score, length })
      if (top.length > limit) top.pop()
    }
    return top.map(({ index: i, score }) => ({
      item: items[i]!,
      score,
      ranges: fuzzyMatch(query, labels[i]!)!.ranges,
    }))
  }
}
