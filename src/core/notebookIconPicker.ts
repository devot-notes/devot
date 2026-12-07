import kubaiCatalog from '../../design/icons/notebook-kubai.json'
import {
  KUBAI_ICON_PREFIX,
  NOTEBOOK_LUCIDE_ICONS,
  NOTEBOOK_SYMBOLS,
  notebookSfOrLucideIcon,
  type NotebookIconCategory,
  type NotebookIconSet,
  type NotebookSymbol,
} from './notebookIcons'

const notebookKubaiIcons: readonly NotebookSymbol[] = Object.entries(kubaiCatalog.symbols).map(
  ([glyph, entry]) => ({
    name: `${KUBAI_ICON_PREFIX}${glyph}`,
    category: entry.category as NotebookIconCategory,
    keywords: entry.keywords,
  }),
)
const kubaiByName = new Map(notebookKubaiIcons.map((s) => [s.name, s]))

export const CATEGORY_KUBAI_GLYPHS: Readonly<Record<NotebookIconCategory, string>> =
  Object.fromEntries(kubaiCatalog.categories.map((c) => [c.id, c.icon])) as Record<
    NotebookIconCategory,
    string
  >

export const notebookIcon = (name: string): NotebookSymbol | undefined =>
  notebookSfOrLucideIcon(name) ?? kubaiByName.get(name)

const iconsBySet: Readonly<Record<NotebookIconSet, readonly NotebookSymbol[]>> = {
  sfSymbols: NOTEBOOK_SYMBOLS,
  lucide: NOTEBOOK_LUCIDE_ICONS,
  kubai: notebookKubaiIcons,
}

export function symbolsInCategory(
  category: NotebookIconCategory,
  set: NotebookIconSet = 'sfSymbols',
): NotebookSymbol[] {
  return iconsBySet[set].filter((s) => s.category === category)
}

export function searchNotebookSymbols(
  query: string,
  set: NotebookIconSet = 'sfSymbols',
): NotebookSymbol[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return iconsBySet[set].filter((s) => {
    const name = s.name.slice(s.name.indexOf(':') + 1)
    const texts = [name, name.replace(/[.-]/g, ' '), ...s.keywords]
    return words.every((w) => texts.some((text) => text.includes(w)))
  })
}
