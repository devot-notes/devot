import type { TagColorValue } from '../../../core/storage'
import type { NoteSummary } from '../../../core'
import type { BookNode } from '../../../core/books'
import { parseSearch, tagClause } from '../../../core/search'
import { sameName } from '../../../core/tagNames'
import { shortcutLabel } from '../commands/keys'
import { COMMANDS, commandKeys, type CommandHandlers } from '../commands/registry'
import { displayTitle } from '../headlines'
import type { MessageKey } from '../i18n'
import { PALETTE_SOURCES, SOURCE_KEYS, type PaletteEntry, type PaletteSource } from './results'

/**
 * The commands the window has a handler for, in registry order, labelled
 * through `label` (the catalog), with their first key in effect. Commands marked
 * `palette: false` (opening the palette, notebook row keys) are left out.
 */
export function commandEntries(
  handlers: CommandHandlers,
  label: (key: MessageKey) => string,
): PaletteEntry[] {
  return COMMANDS.flatMap((c): PaletteEntry[] => {
    const handler = handlers[c.id]
    if (!handler || ('palette' in c && c.palette === false)) return []
    const key = commandKeys(c.id)[0]
    return [
      {
        kind: 'command',
        id: c.id,
        label: label(handler.label ?? c.label),
        description: label(`palette.group.${c.group}`),
        ...(key === undefined ? {} : { shortcut: shortcutLabel(key) }),
      },
    ]
  })
}

/**
 * Notebooks in sidebar order (each with its parent's name), tags, and notes
 * newest first (each with its notebook's name; untitled ones by `headlines`, as the list shows them).
 */
export function libraryEntries(source: {
  tree: readonly BookNode[]
  tags: readonly { id: string; name: string; color?: TagColorValue | null }[]
  notes: readonly NoteSummary[]
  savedSearches?: readonly { id: string; name: string; query: string }[]
  headlines: ReadonlyMap<string, string>
}): { book: PaletteEntry[]; tag: PaletteEntry[]; saved: PaletteEntry[]; note: PaletteEntry[] } {
  const book: PaletteEntry[] = []
  const names = new Map<string, string>()
  const walk = (nodes: readonly BookNode[], parent: string | undefined) => {
    for (const n of nodes) {
      names.set(n.id, n.name)
      book.push({
        kind: 'book',
        id: n.id,
        label: n.name,
        bookIcon: { icon: n.icon, color: n.iconColor },
        ...(parent === undefined ? {} : { detail: parent }),
      })
      walk(n.children, n.name)
    }
  }
  walk(source.tree, undefined)
  const note = [...source.notes]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((n): PaletteEntry => {
      const name = n.bookId === null ? undefined : names.get(n.bookId)
      return {
        kind: 'note',
        id: n.id,
        label: displayTitle(n.title, source.headlines.get(n.id)),
        ...(name === undefined ? {} : { detail: name }),
      }
    })
  const tag = source.tags.map((t): PaletteEntry => ({
    kind: 'tag',
    id: t.id,
    label: t.name,
    ...(t.color ? { tagColor: t.color } : {}),
  }))
  const saved = (source.savedSearches ?? []).map((s): PaletteEntry => ({
    kind: 'saved',
    id: s.id,
    label: s.name,
    detail: s.query,
  }))
  return { book, tag, saved, note }
}

export function sourceEntries(
  label: (key: MessageKey) => string,
  hasSaved: boolean,
): PaletteEntry[] {
  const names: Record<PaletteSource, MessageKey> = {
    command: 'palette.source.command',
    book: 'palette.source.book',
    tag: 'palette.source.tag',
    saved: 'sidebar.savedSearches',
    outline: 'palette.source.outline',
    line: 'palette.source.line',
    note: 'palette.source.note',
  }
  return PALETTE_SOURCES.filter((source) => source !== 'saved' || hasSaved).map(
    (source): PaletteEntry => {
      const key = SOURCE_KEYS[source]
      return {
        kind: 'source',
        id: source,
        label: label(names[source]),
        ...(key === undefined ? {} : { shortcut: key }),
      }
    },
  )
}

/** The query with a clause for the tag added, unless it already has one. */
export function withTagClause(query: string, tag: { id: string; name: string }): string {
  const has = parseSearch(query).some(
    (c) =>
      !c.negate &&
      ((c.field === 'tag' && sameName(c.value, tag.name)) ||
        (c.field === 'tagId' && c.value === tag.id)),
  )
  if (has) return query
  const clause = tagClause(tag)
  const base = query.trimEnd()
  return base === '' ? `${clause} ` : `${base} ${clause} `
}
