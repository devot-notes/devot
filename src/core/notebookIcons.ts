// Notebook icon catalogs by category, with searchable aliases. Rust validates the same names.
import lucideCatalog from '../../design/icons/notebook-lucide.json'
import catalog from '../../design/icons/notebook-symbols.json'
import { NOTEBOOK_KUBAI_NAMES } from './notebookKubaiNames'

export const NOTEBOOK_ICON_CATEGORIES = [
  'people',
  'nature',
  'communication',
  'media',
  'business',
  'development',
  'design',
  'files',
  'travel',
  'home',
  'gaming',
  'tools',
] as const
export type NotebookIconCategory = (typeof NOTEBOOK_ICON_CATEGORIES)[number]

export interface NotebookSymbol {
  name: string
  category: NotebookIconCategory
  keywords: readonly string[]
}

export const DEFAULT_NOTEBOOK_SYMBOL = 'book.closed'

export const NOTEBOOK_SYMBOLS: readonly NotebookSymbol[] = Object.entries(catalog.symbols).map(
  ([name, entry]) => ({
    name,
    category: entry.category as NotebookIconCategory,
    keywords: entry.keywords,
  }),
)

const byName = new Map(NOTEBOOK_SYMBOLS.map((s) => [s.name, s]))

export const CATEGORY_ICONS: Readonly<Record<NotebookIconCategory, string>> = Object.fromEntries(
  catalog.categories.map((c) => [c.id, c.icon]),
) as Record<NotebookIconCategory, string>

export const LUCIDE_ICON_PREFIX = 'lucide:'
export const KUBAI_ICON_PREFIX = 'kubai:'

export type NotebookIconSet = 'sfSymbols' | 'lucide' | 'kubai'

/** `name` is what `books.icon` stores: `lucide:<glyph>`. */
export const NOTEBOOK_LUCIDE_ICONS: readonly NotebookSymbol[] = Object.entries(
  lucideCatalog.symbols,
).map(([glyph, entry]) => ({
  name: `${LUCIDE_ICON_PREFIX}${glyph}`,
  category: entry.category as NotebookIconCategory,
  keywords: entry.keywords,
}))

const lucideByName = new Map(NOTEBOOK_LUCIDE_ICONS.map((s) => [s.name, s]))

export const CATEGORY_LUCIDE_GLYPHS: Readonly<Record<NotebookIconCategory, string>> =
  Object.fromEntries(lucideCatalog.categories.map((c) => [c.id, c.icon])) as Record<
    NotebookIconCategory,
    string
  >

export function isNotebookSymbol(name: unknown): name is string {
  return typeof name === 'string' && byName.has(name)
}

export function isNotebookIcon(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    (byName.has(name) || lucideByName.has(name) || kubaiGlyphOf(name) !== null)
  )
}

export const notebookSfOrLucideIcon = (name: string): NotebookSymbol | undefined =>
  byName.get(name) ?? lucideByName.get(name)

/** The Lucide glyph of a stored icon; null for an SF Symbol or a name outside the catalog. */
export const lucideGlyphOf = (icon: string | null): string | null =>
  icon !== null && lucideByName.has(icon) ? icon.slice(LUCIDE_ICON_PREFIX.length) : null

export function kubaiGlyphOf(icon: string | null): string | null {
  if (!icon?.startsWith(KUBAI_ICON_PREFIX)) return null
  const glyph = icon.slice(KUBAI_ICON_PREFIX.length)
  return NOTEBOOK_KUBAI_NAMES.has(glyph) ? glyph : null
}

export const notebookIconSet = (icon: string): NotebookIconSet =>
  kubaiGlyphOf(icon) !== null ? 'kubai' : lucideByName.has(icon) ? 'lucide' : 'sfSymbols'
