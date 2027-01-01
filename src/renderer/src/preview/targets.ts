import type { ShownPiece } from './dom'
import { ISLAND_ATTRIBUTE } from './islands'

interface Targets {
  islands: Element[]
  hosts: string[]
}

const IMAGE_HOST = 'data-remote-image-host'
const SELECTOR = `[${ISLAND_ATTRIBUTE}], [${IMAGE_HOST}]`
// A patch can reuse a DOM element but always replaces its piece's node list.
const known = new WeakMap<readonly ChildNode[], Targets>()

function inPiece(nodes: readonly ChildNode[]): Targets {
  const saved = known.get(nodes)
  if (saved) return saved
  const targets: Targets = { islands: [], hosts: [] }
  function add(el: Element) {
    if (el.hasAttribute(ISLAND_ATTRIBUTE)) targets.islands.push(el)
    const host = el.getAttribute(IMAGE_HOST)
    if (host) targets.hosts.push(host)
  }
  for (const node of nodes) {
    if (!(node instanceof Element)) continue
    add(node)
    for (const child of node.querySelectorAll(SELECTOR)) add(child)
  }
  known.set(nodes, targets)
  return targets
}

/** Collect only the original Markdown elements, in their current reading order. */
export function previewTargets(pieces: readonly ShownPiece[]): Targets {
  const islands: Element[] = []
  const hosts = new Set<string>()
  for (const { nodes } of pieces) {
    if (!nodes.length) continue
    const found = inPiece(nodes)
    for (const el of found.islands) islands.push(el)
    for (const site of found.hosts) hosts.add(site)
  }
  return { islands, hosts: [...hosts] }
}
