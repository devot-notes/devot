import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

export type OutlineDocument = Pick<
  PDFDocumentProxy,
  'numPages' | 'getDestination' | 'getPageIndex'
> & { getOutline: () => Promise<unknown> }
type Destination = string | readonly unknown[]
interface Chapter {
  title: string
  depth: number
  dest: Destination
}
export const MAX_CHAPTERS = 4096
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// Iterate a bounded prefix in reading order. A heading can own useful
// subheadings even when its own action is external and must be ignored.
export function chapters(data: unknown) {
  const items: Chapter[] = []
  const seen = new Set<unknown>()
  const stack = Array.isArray(data) ? [{ nodes: data as unknown[], index: 0 }] : []
  let visited = 0
  while (stack.length) {
    const current = stack.at(-1)!
    if (current.index >= current.nodes.length) {
      stack.pop()
      continue
    }
    if (visited++ >= MAX_CHAPTERS) return { items, partial: true }
    const node = current.nodes[current.index++]
    if (!record(node) || seen.has(node)) continue
    seen.add(node)
    const title = typeof node.title === 'string' ? node.title.slice(0, 512).trim() : ''
    const dest: unknown = node.dest
    if (
      title &&
      !node.url &&
      !node.unsafeUrl &&
      !node.action &&
      ((typeof dest === 'string' && dest.length > 0 && dest.length <= 1024) ||
        (Array.isArray(dest) && dest.length))
    ) {
      items.push({ title, dest, depth: Math.min(stack.length - 1, 4) })
    }
    if (Array.isArray(node.items) && node.items.length)
      stack.push({ nodes: node.items as unknown[], index: 0 })
  }
  return { items, partial: false }
}

// Resolve just the page. Ignore all PDF zoom, scripts, URLs and remote actions.
export async function chapterPage(doc: OutlineDocument, dest: Destination) {
  const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest
  const target: unknown = explicit?.[0]
  let index: number
  if (typeof target === 'number') index = target
  else if (
    record(target) &&
    typeof target.num === 'number' &&
    Number.isSafeInteger(target.num) &&
    target.num > 0 &&
    typeof target.gen === 'number' &&
    Number.isSafeInteger(target.gen) &&
    target.gen >= 0
  )
    index = await doc.getPageIndex({ num: target.num, gen: target.gen })
  else return
  if (Number.isInteger(index) && index >= 0 && index < doc.numPages) return index + 1
}
