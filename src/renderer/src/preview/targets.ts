import type { ShownPiece } from './dom'
import { ISLAND_ATTRIBUTE } from './islands'

interface ReadingTable {
  table: HTMLTableElement
  measured?: { key: string; wide: boolean; header: HTMLTableCellElement | null }
}

interface Targets {
  islands: Element[]
  tables: ReadingTable[]
  hosts: string[]
}

const IMAGE_HOST = 'data-remote-image-host'
const SELECTOR = `[${ISLAND_ATTRIBUTE}], [${IMAGE_HOST}]`
// A patch can reuse a DOM element but always replaces its piece's node list.
// This also invalidates widths for edits that keep the same number of characters.
const known = new WeakMap<readonly ChildNode[], Targets>()

function inPiece(nodes: readonly ChildNode[]): Targets {
  const saved = known.get(nodes)
  if (saved) return saved
  const targets: Targets = { islands: [], tables: [], hosts: [] }
  function add(el: Element) {
    if (el.hasAttribute(ISLAND_ATTRIBUTE)) targets.islands.push(el)
    const host = el.getAttribute(IMAGE_HOST)
    if (host) targets.hosts.push(host)
  }
  for (const node of nodes) {
    if (!(node instanceof Element)) continue
    if (node instanceof HTMLTableElement) targets.tables.push({ table: node })
    add(node)
    for (const child of node.querySelectorAll(SELECTOR)) add(child)
  }
  known.set(nodes, targets)
  return targets
}

/** Collect only the original Markdown elements, in their current reading order. */
export function previewTargets(pieces: readonly ShownPiece[]): Targets {
  const islands: Element[] = []
  const tables: ReadingTable[] = []
  const hosts = new Set<string>()
  for (const { nodes } of pieces) {
    if (!nodes.length) continue
    const found = inPiece(nodes)
    for (const el of found.islands) islands.push(el)
    for (const entry of found.tables) tables.push(entry)
    for (const site of found.hosts) hosts.add(site)
  }
  return { islands, tables, hosts: [...hosts] }
}

/** Measure once per column and offer expansion only where the pane has room. */
export function updateWideTables(
  body: HTMLElement,
  tables: readonly ReadingTable[],
): HTMLTableCellElement[] {
  if (!tables.length) return []
  const enabled = body.closest('[data-reading-width="moderate"], [data-reading-width="wide"]')
  const colPx = enabled
    ? Number.parseFloat(getComputedStyle(body).getPropertyValue('--note-reading-width'))
    : 0
  if (!Number.isFinite(colPx) || colPx <= 0) {
    for (const entry of tables) {
      if (entry.table.dataset['wideTable']) delete entry.table.dataset['wideTable']
      delete entry.measured
    }
    return []
  }
  const room = body.clientWidth > colPx
  const key = `${colPx}:${room ? 1 : 0}`
  const pending: ReadingTable[] = []
  for (const entry of tables) {
    const { table, measured } = entry
    if (measured?.key === key) {
      if (measured.wide && !table.dataset['wideTable']) table.dataset['wideTable'] = 'true'
      continue
    }
    pending.push(entry)
    table.dataset['wideTable'] = 'true'
  }
  for (const entry of pending) {
    const { table } = entry
    let needed = table.scrollWidth
    for (const row of table.rows) needed = Math.max(needed, row.scrollWidth)
    const wide = needed > colPx + 1
    const header = wide
      ? table.querySelector<HTMLTableCellElement>(':scope > thead > tr > th')
      : null
    entry.measured = { key, wide, header }
  }
  for (const { table, measured } of pending) {
    if (!measured?.wide) delete table.dataset['wideTable']
  }
  if (!room || body.closest('.panes-split')) return []
  const headers: HTMLTableCellElement[] = []
  for (const { measured } of tables) {
    if (measured?.header) headers.push(measured.header)
  }
  return headers
}
