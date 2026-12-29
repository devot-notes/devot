// The note list's multiple selection, as pure functions of the rows listed
// (`order`, top to bottom) and the open note.
//
// Without a selection of its own the list selects the open note. Cmd-click
// adds a row (it becomes the anchor) or takes one out; Shift-click selects
// the rows from the anchor to the clicked one; Shift+Up and Shift+Down move
// the far end of that range (the lead); Select All takes every row. The
// open note stays open while it is selected (see `openAfter`).

import { rowIds, type RowKeys } from './listIndex'

export interface ListSelection {
  ids: readonly string[]
  anchor: string
  lead: string
}

const one = (id: string): ListSelection => ({ ids: [id], anchor: id, lead: id })

const position = (keys: RowKeys, id: string) =>
  'order' in keys ? (keys.indexOf.get(id) ?? -1) : keys.indexOf(id)

function base(
  current: ListSelection | undefined,
  open: string | undefined,
  order: RowKeys,
  needMembers = false,
): ListSelection | undefined {
  if (current) {
    const listed = 'order' in order ? order.indexOf : new Set(order)
    // A new range replaces existing members. Only a missing anchor or
    // lead needs the selected rows to recover a valid starting point.
    if (!needMembers && listed.has(current.anchor) && listed.has(current.lead)) return current
    const ids = current.ids.filter((id) => listed.has(id))
    // An anchor or lead no longer listed falls back to a selected row.
    const anchor = listed.has(current.anchor) ? current.anchor : ids[0]
    const lead = listed.has(current.lead) ? current.lead : anchor
    if (anchor !== undefined && lead !== undefined) return { ids, anchor, lead }
  }
  return open !== undefined && position(order, open) >= 0 ? one(open) : undefined
}

function inOrder(ids: readonly string[], order: RowKeys) {
  const selected = new Set(ids)
  // Use the cheaper of sorting a sparse selection and visiting the list.
  if ('order' in order && selected.size * Math.log2(selected.size + 1) < order.order.length) {
    const positions: number[] = []
    for (const key of selected) {
      const at = order.indexOf.get(key)
      if (at !== undefined) positions.push(at)
    }
    return positions.sort((a, b) => a - b).map((i) => order.order[i]!)
  }
  return rowIds(order).filter((id) => selected.has(id))
}

function range(order: RowKeys, from: number, to: number) {
  return rowIds(order).slice(Math.min(from, to), Math.max(from, to) + 1)
}

// Prefer the next listed selection even if the current IDs came from an
// earlier sort. A sparse selection can span tens of thousands of rows.
function nextAnchor(ids: readonly string[], order: RowKeys, id: string) {
  const at = position(order, id)
  if ('order' in order) {
    let before = -1
    let after = order.order.length
    for (const candidate of ids) {
      const i = order.indexOf.get(candidate)!
      if (i > at) after = Math.min(after, i)
      else if (i < at) before = Math.max(before, i)
    }
    return order.order[after] ?? order.order[before] ?? ids[0]!
  }
  const selected = new Set(ids)
  for (let i = at + 1; i < order.length; i++) if (selected.has(order[i]!)) return order[i]!
  for (let i = at - 1; i >= 0; i--) if (selected.has(order[i]!)) return order[i]!
  return ids[0]!
}

export function selectToggle(
  current: ListSelection | undefined,
  open: string | undefined,
  id: string,
  order: RowKeys,
): ListSelection {
  const from = base(current, open, order, true)
  if (!from) return one(id)
  if (!from.ids.includes(id)) {
    return { ids: inOrder([...from.ids, id], order), anchor: id, lead: id }
  }
  // The only selected row stays selected.
  if (from.ids.length === 1) return from
  const ids = from.ids.filter((x) => x !== id)
  if (from.anchor !== id && ids.includes(from.anchor)) {
    return { ids, anchor: from.anchor, lead: from.anchor }
  }
  const anchor = nextAnchor(ids, order, id)
  return { ids, anchor, lead: anchor }
}

export function selectRange(
  current: ListSelection | undefined,
  open: string | undefined,
  id: string,
  order: RowKeys,
): ListSelection {
  const from = base(current, open, order)
  if (!from) return one(id)
  const first = position(order, from.anchor)
  const last = position(order, id)
  if (first < 0 || last < 0) return one(id)
  return { ids: range(order, first, last), anchor: from.anchor, lead: id }
}

/**
 * Shift+Up (-1) or Shift+Down (1): moves the lead one row and selects the
 * rows from the anchor to it. Undefined at the end of the list.
 */
export function selectStep(
  current: ListSelection | undefined,
  open: string | undefined,
  by: -1 | 1,
  order: RowKeys,
): ListSelection | undefined {
  const from = base(current, open, order)
  if (!from) return undefined
  const first = position(order, from.anchor)
  const last = position(order, from.lead) + by
  const lead = rowIds(order)[last]
  if (lead === undefined || first < 0) return undefined
  return { ids: range(order, first, last), anchor: from.anchor, lead }
}

export function selectAll(
  current: ListSelection | undefined,
  open: string | undefined,
  order: RowKeys,
): ListSelection | undefined {
  const from = base(current, open, order)
  const anchor = from?.anchor ?? rowIds(order)[0]
  if (anchor === undefined) return undefined
  return { ids: rowIds(order).slice(), anchor, lead: from?.lead ?? anchor }
}

/**
 * The note a key acts on: the open note while the selection holds it, else
 * the selection's lead (a Cmd-click may have just taken the open note out,
 * before it stopped being open), else the focused row.
 */
export function keyTarget(
  selection: ListSelection | undefined,
  selected: string | undefined,
  focused: string | undefined,
): string | undefined {
  if (!selection) return focused
  return selected !== undefined && selection.ids.includes(selected) ? selected : selection.lead
}

/**
 * The note that is open with this selection: the open note while it is
 * selected, else the anchor, else the lead, else the last selected one.
 */
export function openAfter(selection: ListSelection, open: string | undefined): string | undefined {
  const { ids } = selection
  if (open !== undefined && ids.includes(open)) return open
  if (ids.includes(selection.anchor)) return selection.anchor
  if (ids.includes(selection.lead)) return selection.lead
  return ids.at(-1)
}
