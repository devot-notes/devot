// Writes the Kubai layered icons and line fallbacks Devot draws (design/icons/kubai.json) from the kubai-icons package: their SVG content, and a stylesheet for their tint paint. `--check` fails instead of writing when either is stale.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as layered from 'kubai-icons'
import * as kubai from 'kubai-icons/line'
import type { KubaiIconData, KubaiLineVariant } from 'kubai-icons'

export const GLYPHS_TS = 'src/renderer/src/icons/kubaiGlyphs.ts'
export const GLYPHS_CSS = 'src/renderer/src/icons/kubaiGlyphs.css'
const CATALOG = 'design/icons/kubai.json'
const NOTEBOOK_CATALOG = 'design/icons/notebook-kubai.json'
const NOTEBOOK_NAMES_TS = 'src/core/notebookIconNames.ts'

const STROKE_WIDTH = 2
const VARIANTS: Readonly<Record<string, KubaiLineVariant>> = {
  fill: 'fill',
  outline: 'outline',
}
const TINT_FILL = 'var(--kl-fill, color-mix(in srgb, currentColor 20%, var(--kl-bg, #FFFFFF)))'

const LICENSE = `/*
 * Kubai Icons (https://icons.kubai.design/), MIT License.
 * Copyright (c) 2026 Kubai087 and the Kubai Icons contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
 * NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
 * OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */`

const exportName = (name: string) =>
  name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')

/** Drops hidden animation-only layers and unwraps bare `<g>` tags that carry no mask. */
function simplifyStatic(markup: string): string {
  const stack: ('hide' | 'keep' | 'drop')[] = []
  let hidden = 0
  return markup.replace(/<g( [^>]*)?>|<\/g>|<[^>]+>/g, (tag, attrs: string | undefined) => {
    if (tag === '</g>') {
      const mode = stack.pop()
      if (mode === 'hide') hidden--
      return mode === 'keep' && hidden === 0 ? tag : ''
    }
    if (tag.startsWith('<g') && (tag[2] === ' ' || tag[2] === '>')) {
      if (/opacity="0"/.test(attrs ?? '')) {
        stack.push('hide')
        hidden++
        return ''
      }
      const keep = /mask=/.test(attrs ?? '')
      stack.push(keep ? 'keep' : 'drop')
      return keep && hidden === 0 ? tag : ''
    }
    return hidden > 0 ? '' : tag
  })
}

function parseKey(key: string): { icon: string; variant: KubaiLineVariant } {
  const split = key.indexOf(':')
  if (split < 0) return { icon: key, variant: 'solid-tint' }
  const icon = key.slice(0, split)
  const suffix = key.slice(split + 1)
  const variant = VARIANTS[suffix]
  if (!variant) throw new Error(`E_KUBAI_UNKNOWN_VARIANT ${key}`)
  return { icon, variant }
}

/** The two generated files, from the app and notebook catalogs' Kubai names. */
export function render(
  catalog: { symbols: Record<string, string> },
  notebookNames: readonly string[] = [],
  categories: Record<string, { category: string }> = {},
): { ts: string; css: string } {
  const icons = kubai as unknown as Record<string, KubaiIconData | undefined>
  const keys = [...new Set([...Object.values(catalog.symbols), ...notebookNames])].sort()
  const paints = new Map<string, string>()
  const imports: string[] = []
  const moving: string[] = []
  const accents: string[] = []
  const categoryColors: Record<string, string> = {
    nature: 'green',
    communication: 'blue',
    media: 'pink',
    business: 'green',
    development: 'purple',
    design: 'pink',
    files: 'orange',
    travel: 'blue',
    home: 'orange',
    gaming: 'purple',
    tools: 'purple',
  }
  const colors: Record<string, string> = {}
  for (const [color, names] of Object.entries({
    orange:
      'circle-pause pencil-check folder folder-open folder-plus inbox archive book-open coffee lightbulb sun flame pizza pencil key-round history notepad triangle-alert',
    green:
      'circle-plus check pencil-plus leaf trees tree-pine sprout flower plant forest globe circle-check list-checks badge-verified table puzzle wifi battery banknote chart-bar',
    pink: 'gallery-view heart rose music music-2 headphones camera palette paintbrush swatch-book gamepad-2 gift megaphone',
    purple:
      'grid circle-dashed settings terminal sparkles wand-sparkles moon star brain code braces blocks layers network image images kanban video film brush message-square',
    red: 'trash pin pin-off calendar circle-x archive-x alarm-clock',
    blue: 'file-text copy notebook search plug sync cloud share',
  })) {
    for (const name of names.split(' ')) colors[name] = color
  }
  const glyphs = keys.map((key) => {
    const { icon, variant } = parseKey(key)
    const full = (layered as unknown as Record<string, KubaiIconData>)[exportName(icon)]
    const category = categories[key]?.category
    const accent = colors[icon] ?? (category && categoryColors[category]) ?? 'blue'
    const badge = full?.tone ? ` --ki-b: ${full.tone};` : ''
    accents.push(
      `.icon-kubai[data-kubai="${key}"] { --ki-c: var(--color-tag-icon-${accent});${badge} }`,
    )
    // Explicit fill and outline pairs encode state. Keep the original line variants.
    if (full && !key.includes(':')) {
      const ref = `icon${imports.length}`
      imports.push(`import ${ref} from 'kubai-icons/icons/${icon}'`)
      moving.push(`  '${key}': ${ref},`)
      if (/<script|<foreignObject|\son\w+=|href=|[^\u6587\x20-\x7e]/i.test(full.markup))
        throw new Error(`E_KUBAI_UNSAFE_MARKUP ${key}`)
      for (const [, paint] of full.markup.matchAll(/ style="([^"]*)"/g)) {
        if (paint && !paints.has(paint)) paints.set(paint, `ki-p${paints.size}`)
      }
      return `  '${key}': painted(${ref}),`
    }
    const data = icons[exportName(icon)]
    if (!data || typeof data.markup !== 'string') throw new Error(`E_KUBAI_UNKNOWN_ICON ${key}`)
    const svg = kubai.toSvg(data, { variant, strokeWidth: STROKE_WIDTH, id: '__K__' })
    const raw = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
    if (/<script|\son\w+=|[^\x20-\x7e]/i.test(raw)) throw new Error(`E_KUBAI_UNSAFE_MARKUP ${key}`)
    // The window's CSP refuses style attributes, and tint fills belong in CSS so dark mode and Glass can override `--kl-fill`.
    const content = simplifyStatic(raw)
      .replace(/ pathLength="1"/g, '')
      .replace(/ data-(?:l|vc)="[^"]*"/g, '')
      .replaceAll(`fill="${TINT_FILL}"`, () => {
        const paint = 'fill:var(--kl-fill,color-mix(in srgb,currentColor 20%,transparent))'
        if (!paints.has(paint)) paints.set(paint, 'ki-fill')
        return `class="${paints.get(paint)}"`
      })
      .replace(/ style="([^"]*)"/g, (_, paint: string) => {
        if (!paints.has(paint)) paints.set(paint, `ki-p${paints.size}`)
        return ` class="${paints.get(paint)}"`
      })
    if (/ style=| class="(?!ki-)/.test(content))
      throw new Error(`E_KUBAI_UNEXPECTED_ATTRIBUTE ${key}`)
    return `  ${JSON.stringify(key)}: ${JSON.stringify('<g class="ki-line">' + content + '</g>')},`
  })
  const ts = `${LICENSE}
// Generated by scripts/icons/kubai.ts from kubai-icons (pnpm icons:kubai); do not edit.
import './kubaiGlyphs.css'
export { installKubaiMotion } from './kubaiMotion'
import type { KubaiIconData } from 'kubai-icons'
${imports.join('\n')}

export const KUBAI_LAYERED: Readonly<Record<string, KubaiIconData>> = {
${moving.join('\n')}
}

const paints: Record<string, string> = ${JSON.stringify(Object.fromEntries(paints))}
// The window forbids inline CSS. Use only the paints collected from the pinned package.
function painted(icon: KubaiIconData): string {
  return icon.markup.replace(/ style="([^"]*)"/g, (_, paint: string) => ' class="' + paints[paint] + '"')
}

export const KUBAI_GLYPHS: Readonly<Record<string, string>> = {
${glyphs.join('\n')}
}
`
  const css = `${LICENSE}
/* Generated by scripts/icons/kubai.ts from kubai-icons (pnpm icons:kubai); do not edit. */
${accents.join('\n')}
.icon-kubai .ki-line { color: var(--ki-c, currentColor); }
.icon-kubai.book-icon-colored[data-kubai] { --ki-c: currentColor; }
${[...paints].map(([paint, name]) => `.${name} { ${paint}; }`).join('\n')}
`
  return { ts, css }
}

function storedNames(label: string, names: readonly string[]) {
  return `export const NOTEBOOK_${label}_NAMES: ReadonlySet<string> = new Set(
  '${names.join(' ')}'.split(
    ' ',
  ),
)
`
}

function catalogNames(file: string) {
  return Object.keys(JSON.parse(readFileSync(file, 'utf8')).symbols).sort()
}

function main() {
  const catalog = JSON.parse(readFileSync(CATALOG, 'utf8'))
  const notebooks = JSON.parse(readFileSync(NOTEBOOK_CATALOG, 'utf8'))
  const names = Object.keys(notebooks.symbols).sort()
  const { ts, css } = render(catalog, names, notebooks.symbols)
  const files = [
    [GLYPHS_TS, ts],
    [GLYPHS_CSS, css],
    [
      NOTEBOOK_NAMES_TS,
      `// Generated by scripts/icons/kubai.ts (pnpm icons:kubai); do not edit.
${storedNames('KUBAI', names)}${storedNames('LUCIDE', catalogNames('design/icons/notebook-lucide.json'))}${storedNames('SF', catalogNames('design/icons/notebook-symbols.json'))}`,
    ],
  ] as const
  if (process.argv.includes('--check')) {
    const stale = files.filter(([path, text]) => {
      try {
        return readFileSync(path, 'utf8') !== text
      } catch {
        return true
      }
    })
    if (stale.length > 0) {
      console.error(
        `E_KUBAI_GLYPHS_STALE ${stale.map(([path]) => path).join(' ')}: run pnpm icons:kubai`,
      )
      process.exit(1)
    }
    return
  }
  for (const [path, text] of files) writeFileSync(path, text)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
