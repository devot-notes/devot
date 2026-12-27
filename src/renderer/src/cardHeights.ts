import { sameItems } from '../../core/arrays'
import type { EntryOffsets } from './listWindow'

// Cards vary in height. Each measured range stores its known total and count,
// so a new estimate for all unknown cards never requires rewriting the offsets.
interface Range {
  sum: number
  count: number
  left?: Range | undefined
  right?: Range | undefined
}

export interface CardHeights {
  order: readonly string[]
  index: ReadonlyMap<string, number>
  measured: boolean
  root: Range | undefined
}

function join(left: Range | undefined, right: Range | undefined): Range | undefined {
  return left || right
    ? {
        sum: (left?.sum ?? 0) + (right?.sum ?? 0),
        count: (left?.count ?? 0) + (right?.count ?? 0),
        left,
        right,
      }
    : undefined
}

function write(range: Range | undefined, length: number, at: number, height: number): Range {
  if (length === 1) return range?.sum === height ? range : { sum: height, count: 1 }
  const half = length >>> 1
  let left = range?.left
  let right = range?.right
  if (at < half) left = write(left, half, at, height)
  else right = write(right, length - half, at - half, height)
  return range && range.left === left && range.right === right ? range : join(left, right)!
}

function indexOfEntries(order: readonly string[]) {
  const index = new Map<string, number>()
  for (let i = 0; i < order.length; i++) index.set(order[i]!, i)
  return index
}

/** Rebuild only on reorder. Measured rows and cards keep their own heights across moves. */
export function cardHeights(
  order: readonly string[],
  previous?: CardHeights,
  positions?: ReadonlyMap<string, number>,
): CardHeights {
  if (previous && sameItems(order, previous.order))
    return { ...previous, order, index: positions ?? previous.index }
  const index = positions ?? indexOfEntries(order)
  if (!previous?.root || order.length === 0)
    return { order, index, root: undefined, measured: false }
  // Sparse measurements are cheaper to insert directly than to traverse the
  // entire new order. A dense rebuild visits each range only once.
  const dense = previous.root.count * Math.ceil(Math.log2(order.length)) >= order.length
  const heights = dense ? new Float64Array(order.length) : undefined
  let sparse: Range | undefined
  const visit = (node: Range, start: number, end: number) => {
    if (end - start === 1) {
      const to = index.get(previous.order[start]!)
      if (to === undefined) return
      if (heights) heights[to] = node.sum
      else sparse = write(sparse, order.length, to, node.sum)
      return
    }
    const middle = (start + end) >>> 1
    if (node.left) visit(node.left, start, middle)
    if (node.right) visit(node.right, middle, end)
  }
  visit(previous.root, 0, previous.order.length)
  if (!heights) return { order, index, root: sparse, measured: !!sparse }
  const build = (start: number, end: number): Range | undefined => {
    if (end - start === 1) return heights[start] ? { sum: heights[start]!, count: 1 } : undefined
    const middle = (start + end) >>> 1
    return join(build(start, middle), build(middle, end))
  }
  const root = build(0, order.length)
  return { order, index, root, measured: !!root }
}

/** Each changed card copies only a logarithmic path, sharing untouched ranges across renders. */
export function measureCards(
  before: CardHeights,
  heights: ReadonlyMap<string, number>,
): CardHeights {
  let root = before.root
  for (const [id, height] of heights) {
    const at = before.index.get(id)
    if (at === undefined || !Number.isFinite(height) || height <= 0) continue
    root = write(root, before.order.length, at, height)
  }
  return root === before.root ? before : { ...before, root, measured: true }
}

function prefix(range: Range | undefined, length: number, end: number, estimate: number): number {
  if (!range || !end) return end * estimate
  if (end === length) return range.sum + (length - range.count) * estimate
  const half = length >>> 1
  return end <= half
    ? prefix(range.left, half, end, estimate)
    : prefix(range.left, half, half, estimate) +
        prefix(range.right, length - half, end - half, estimate)
}

/** One column is a contiguous range of the board's selection order. */
export function cardOffsets(
  heights: CardHeights,
  start: number,
  count: number,
  gap: number,
): EntryOffsets {
  const { root, order } = heights
  const estimate = root ? root.sum / root.count : 0
  const base = prefix(root, order.length, start, estimate)
  return {
    length: count + 1,
    at(i) {
      if (!Number.isInteger(i) || i < 0 || i > count) return undefined
      return prefix(root, order.length, start + i, estimate) - base + i * gap
    },
  }
}
