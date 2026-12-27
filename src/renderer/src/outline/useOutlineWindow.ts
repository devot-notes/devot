import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { entryOffsets, windowRuns } from '../listWindow'
import { sizes } from '../theme/tokens'
import type { OutlineHeading } from './headings'

const WINDOW_FROM = 160
const ROW = Number.parseFloat(sizes['size.note-info-row'])
const WITH_PATH = Number.parseFloat(sizes['size.settings-row'])
const STEP = ROW * 8

/** A heading has one line, plus its parent path in filtered results. */
function outlineLayout(
  headings: readonly OutlineHeading[],
  shown: readonly number[],
  filtered: boolean,
) {
  const byKey = new Map<string, number>()
  const byHeading = new Map<number, number>()
  const counts = new Map<number, number>()
  const rows = shown.map((index, at) => {
    const heading = headings[index]!
    byKey.set(heading.key, at)
    byHeading.set(index, at)
    const group = filtered ? -1 : heading.parent
    const position = (counts.get(group) ?? 0) + 1
    counts.set(group, position)
    const height = heading.task || (filtered && heading.parent >= 0) ? WITH_PATH : ROW
    return { index, height, group, position }
  })
  const offsets =
    rows.length > WINDOW_FROM
      ? entryOffsets(
          rows.map((row) => row.height),
          0,
        )
      : null
  return { rows, offsets, byKey, byHeading, counts }
}

export function useOutlineWindow(
  headings: readonly OutlineHeading[],
  shown: readonly number[],
  filter: string,
  marked: number,
  active: string | null,
  scope?: string,
) {
  const list = useRef<HTMLUListElement>(null)
  const [view, setView] = useState({ top: 0, height: ROW * 24 })
  const filtered = !!filter
  const layout = useMemo(
    () => outlineLayout(headings, shown, filtered),
    [headings, shown, filtered],
  )
  const { rows, offsets, byKey, byHeading, counts } = layout
  const current = byHeading.get(marked) ?? -1
  const at = active === null ? undefined : byKey.get(active)
  const stop = at ?? (current >= 0 ? current : 0)
  const read = useCallback(() => {
    const el = list.current
    if (!el) return
    // Scroll in batches; extra rows on both sides cover movement between batches.
    const top = Math.floor(el.scrollTop / STEP) * STEP
    const height = el.clientHeight || ROW * 24
    setView((before) => (before.top === top && before.height === height ? before : { top, height }))
  }, [])
  const lastFilter = useRef({ filter, scope })
  useLayoutEffect(() => {
    if (lastFilter.current.filter === filter && lastFilter.current.scope === scope) return
    lastFilter.current = { filter, scope }
    if (list.current) list.current.scrollTop = 0
    read()
  }, [filter, scope, read])
  const windowed = offsets !== null
  useLayoutEffect(() => {
    const el = list.current
    if (!el || !windowed) return
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [windowed, read])
  // Follow section changes in the note, never a keyboard user navigating the tree.
  const previous = useRef<number | null>(null)
  const currentStart = offsets?.[current]
  const currentEnd = offsets?.[current + 1]
  useLayoutEffect(() => {
    const el = list.current
    if (!el || filtered || current < 0) {
      previous.current = null
      return
    }
    if (previous.current === current) return
    previous.current = current
    if (el.contains(document.activeElement) || !el.clientHeight) return
    const item = el.querySelector<HTMLElement>('[aria-current]')?.parentElement
    if (!item) return
    const top = currentStart ?? item.offsetTop
    const bottom = currentEnd ?? top + item.offsetHeight
    if (top < el.scrollTop) el.scrollTop = top
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight
    else return
    read()
  }, [current, filtered, currentStart, currentEnd, read])

  const runs = offsets
    ? windowRuns(offsets, 0, view, STEP * 2, [current, stop])
    : [[0, rows.length] as const]
  const visible = runs.flatMap(([start, end]) =>
    rows.slice(start, end).map((row, local) => ({
      ...row,
      siblings: counts.get(row.group),
      top: offsets?.[start + local],
    })),
  )
  return {
    visible,
    list,
    tabStop: shown[stop],
    totalHeight: offsets?.[rows.length],
    onScroll: offsets ? read : undefined,
    indexOf: (index: number) => byHeading.get(index) ?? -1,
    pageSize: (index: number) => {
      const height = rows[byHeading.get(index) ?? -1]?.height ?? ROW
      return Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / height) - 1)
    },
  }
}
