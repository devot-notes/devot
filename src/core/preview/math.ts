// Math: `$...$`, `$$...$$` and ```math blocks, rendered to MathML by temml,
// which the system web view lays out natively. temml loads only for notes
// that contain math. Its output passes a MathML allowlist before use.
import type { Element, ElementContent, Properties, Root, RootContent } from 'hast'
import { PREVIEW_API_VERSION, type PreviewRenderer } from './registry'

export interface MathEngine {
  render(tex: string, display: boolean): string
  parse(html: string): Root
}

async function loadMathEngine(): Promise<MathEngine> {
  const [{ default: temml }, { fromHtml }] = await Promise.all([
    import('temml'),
    import('hast-util-from-html'),
  ])
  return {
    render: (tex, display) =>
      // `annotate` keeps the TeX in the MathML (shown by no browser), so an
      // exported page imports as math again (htmlImport.ts).
      temml.renderToString(tex, {
        displayMode: display,
        throwOnError: true,
        trust: false,
        annotate: true,
      }),
    parse: (html) => fromHtml(html, { fragment: true }),
  }
}

const MATHML_TAGS = new Set([
  'math',
  'semantics',
  'annotation',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mover',
  'munder',
  'munderover',
  'mmultiscripts',
  'mprescripts',
  'none',
  'mtable',
  'mtr',
  'mtd',
  'mlabeledtr',
  'mpadded',
  'mphantom',
  'mstyle',
  'menclose',
  'merror',
])

const MATHML_ATTRIBUTES = new Set([
  'display',
  'displaystyle',
  'scriptlevel',
  'mathvariant',
  'mathsize',
  'stretchy',
  'fence',
  'separator',
  'lspace',
  'rspace',
  'width',
  'height',
  'depth',
  'voffset',
  'accent',
  'accentunder',
  'movablelimits',
  'largeop',
  'symmetric',
  'minsize',
  'maxsize',
  'linethickness',
  'columnalign',
  'columnspacing',
  'rowalign',
  'rowspacing',
  'columnlines',
  'rowlines',
  'frame',
  'notation',
  'encoding',
])
const SAFE_VALUE = /^[\w .,%#+-]*$/
/** The encoding has a `/`, which SAFE_VALUE refuses. */
const TEX_ENCODING = 'application/x-tex'

function cleanMath(node: RootContent): ElementContent[] {
  if (node.type === 'text') return [node]
  if (node.type !== 'element') return []
  if (!MATHML_TAGS.has(node.tagName)) return node.children.flatMap(cleanMath)
  const properties: Properties = {}
  for (const [key, value] of Object.entries(node.properties)) {
    const name = key.toLowerCase()
    if (!MATHML_ATTRIBUTES.has(name)) continue
    if (SAFE_VALUE.test(String(value)) || (name === 'encoding' && value === TEX_ENCODING)) {
      properties[name] = value
    }
  }
  return [{ ...node, properties, children: node.children.flatMap(cleanMath) }]
}

const isMath = (node: Element) =>
  node.tagName === 'code' &&
  ((node.properties['className'] as string[] | undefined) ?? []).includes('language-math')

function source(node: Element): string {
  return node.children.map((c) => (c.type === 'text' ? c.value : '')).join('')
}

/** As on GitHub, an inline `$` next to a space is not math: "$5 and $6" is prose. */
export const isInlineTex = (tex: string): boolean => tex !== '' && tex.trim() === tex

type Found = { parent: Root | Element; index: number; code: Element; display: boolean }

function findMath(parent: Root | Element, out: Found[] = []): Found[] {
  parent.children.forEach((child, index) => {
    if (child.type !== 'element') return
    const inner =
      child.tagName === 'pre' ? child.children.find((c) => c.type === 'element') : undefined
    if (inner?.type === 'element' && isMath(inner)) {
      out.push({ parent, index, code: inner, display: true })
    } else if (isMath(child)) {
      const tex = source(child)
      if (!isInlineTex(tex)) {
        parent.children[index] = { type: 'text', value: `$${tex}$` }
      } else {
        out.push({ parent, index, code: child, display: false })
      }
    } else {
      findMath(child, out)
    }
  })
  return out
}

const MATH_CACHE_LIMIT = 256

function cloneMathNode(node: ElementContent): ElementContent {
  if (node.type === 'element') {
    return {
      ...node,
      properties: { ...node.properties },
      children: node.children.map(cloneMathNode),
    }
  }
  return { ...node }
}

export function createMathRenderer(
  load: () => Promise<MathEngine> = loadMathEngine,
): PreviewRenderer {
  const renderedCache = new Map<string, ElementContent[]>()
  return {
    id: 'devot.math',
    apiVersion: PREVIEW_API_VERSION,
    async transform(tree, { source: markdown }) {
      if (!markdown.includes('$') && !markdown.includes('math') && !markdown.includes('&')) return
      const found = findMath(tree)
      if (found.length === 0) return
      let engine: MathEngine | undefined
      for (const { parent, index, code, display } of found) {
        const tex = source(code)
        const cacheKey = `${display ? 1 : 0}\u0000${tex}`
        let replacement: ElementContent
        const cached = renderedCache.get(cacheKey)
        if (cached) {
          renderedCache.delete(cacheKey)
          renderedCache.set(cacheKey, cached)
          replacement = {
            type: 'element',
            tagName: display ? 'div' : 'span',
            properties: { className: [display ? 'math-display' : 'math-inline'] },
            children: cached.map(cloneMathNode),
          }
        } else {
          try {
            engine ??= await load()
            const math = engine.parse(engine.render(tex, display)).children.flatMap(cleanMath)
            renderedCache.set(cacheKey, math)
            if (renderedCache.size > MATH_CACHE_LIMIT) {
              renderedCache.delete(renderedCache.keys().next().value!)
            }
            replacement = {
              type: 'element',
              tagName: display ? 'div' : 'span',
              properties: { className: [display ? 'math-display' : 'math-inline'] },
              children: math.map(cloneMathNode),
            }
          } catch {
            replacement = {
              type: 'element',
              tagName: 'code',
              properties: { className: ['math-error'] },
              children: [{ type: 'text', value: tex }],
            }
          }
        }
        // The math takes the block's place in the source (see `rewrite`).
        const replaced = parent.children[index]
        if (replaced?.position) replacement.position = replaced.position
        parent.children[index] = replacement
      }
    },
  }
}
