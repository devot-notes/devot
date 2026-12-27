// Only stored names are needed to validate and display notebook icons.
import { NOTEBOOK_KUBAI_NAMES, NOTEBOOK_LUCIDE_NAMES, NOTEBOOK_SF_NAMES } from './notebookIconNames'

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

export const LUCIDE_ICON_PREFIX = 'lucide:'
export const KUBAI_ICON_PREFIX = 'kubai:'

export type NotebookIconSet = 'sfSymbols' | 'lucide' | 'kubai'

export function isNotebookSymbol(name: unknown): name is string {
  return typeof name === 'string' && NOTEBOOK_SF_NAMES.has(name)
}

export function isNotebookIcon(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    (NOTEBOOK_SF_NAMES.has(name) || lucideGlyphOf(name) !== null || kubaiGlyphOf(name) !== null)
  )
}

/** The Lucide glyph of a stored icon; null for an SF Symbol or a name outside the catalog. */
export function lucideGlyphOf(icon: string | null): string | null {
  if (!icon?.startsWith(LUCIDE_ICON_PREFIX)) return null
  const glyph = icon.slice(LUCIDE_ICON_PREFIX.length)
  return NOTEBOOK_LUCIDE_NAMES.has(glyph) ? glyph : null
}

export function kubaiGlyphOf(icon: string | null): string | null {
  if (!icon?.startsWith(KUBAI_ICON_PREFIX)) return null
  const glyph = icon.slice(KUBAI_ICON_PREFIX.length)
  return NOTEBOOK_KUBAI_NAMES.has(glyph) ? glyph : null
}

export const notebookIconSet = (icon: string): NotebookIconSet =>
  kubaiGlyphOf(icon) !== null ? 'kubai' : lucideGlyphOf(icon) !== null ? 'lucide' : 'sfSymbols'
