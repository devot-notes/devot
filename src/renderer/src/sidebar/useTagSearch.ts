import { useEffect, useMemo, useRef, useState } from 'react'
import { sameItems } from '../../../core/arrays'
import type { TagRecord } from '../../../core/storage'
import type { NoteFilter } from '../../../core/tags'
import { useKept, useStable } from '../stable'
import { readTagSearch, writeTagSearch, type TagSearch } from './tagSearch'

interface Options {
  query: string
  tags: readonly Pick<TagRecord, 'id' | 'name'>[]
  filter: NoteFilter | null
  inView: boolean
  showFilter: (next: NoteFilter | null) => void
  changeQuery: (next: string) => void
}

interface SidebarQuery extends TagSearch {
  text: string
  promoted: string | undefined
}

/** Keep one tag in the ordinary, uncapped view. Promote the selection to
 * search terms on a second click so it can be edited or saved as a whole. */
export function useTagSearch({ query, tags, filter, inView, showFilter, changeQuery }: Options) {
  // An all-notes search hides the previous selection, even before its
  // first results arrive. Clearing that search shows the selection again.
  const empty = !query.trim()
  const visible = inView || empty ? filter : null
  const primary = visible?.kind === 'tag' ? visible.tagId : undefined
  const parsed = useMemo(() => readTagSearch(query, tags), [query, tags])
  const ids = useKept(parsed.ids, sameItems)
  const [blocked, setBlocked] = useState<{
    query: string
    primary: string | undefined
    id: string
  }>()
  if (blocked && (blocked.query !== query || blocked.primary !== primary)) setBlocked(undefined)

  // Keep following tag IDs through renames, but only while the field contains
  // exactly the search produced by this sidebar. Manual edits always win.
  const written = useRef<SidebarQuery | undefined>(undefined)
  const edit = useStable(changeQuery)
  useEffect(() => {
    const previous = written.current
    if (!previous) return
    if (previous.text !== query) {
      written.current = undefined
      return
    }
    const text = writeTagSearch(previous, tags)
    if (text !== undefined && text !== query) {
      written.current = { ...previous, text }
      edit(text)
    }
  }, [query, tags, edit])

  const toggle = useStable((id: string) => {
    if (!tags.some((tag) => tag.id === id)) return
    if (empty && (!visible || primary === id)) {
      showFilter(primary ? null : { kind: 'tag', tagId: id })
      return
    }
    const previous = written.current?.text === query ? written.current : undefined
    const removing = parsed.ids.includes(id)
    let active: TagSearch = previous ?? parsed
    if (removing && !active.ids.includes(id)) {
      // Removing a term in the original draft also takes it out of the base.
      active = parsed
    } else if (
      !previous &&
      !removing &&
      parsed.ids.length &&
      writeTagSearch(parsed, tags) !== query
    ) {
      // A saved view is identified by its exact text. Keep noncanonical
      // spelling, order, unfinished quotes and any inactive terms verbatim.
      active = { base: query, ids: [] }
    }
    const selected = new Set(active.ids)
    if (primary && !parsed.ids.includes(primary)) selected.add(primary)
    if (!selected.delete(id)) selected.add(id)

    const promoted = previous?.promoted ?? (!parsed.ids.length ? primary : undefined)
    if (
      promoted &&
      inView &&
      selected.size === 1 &&
      selected.has(promoted) &&
      tags.some((tag) => tag.id === promoted)
    ) {
      written.current = undefined
      setBlocked(undefined)
      showFilter({ kind: 'tag', tagId: promoted })
      if (active.base) edit(active.base)
      return
    }
    const next = { base: active.base, ids: [...selected] }
    const text = writeTagSearch(next, tags)
    if (text === undefined) {
      setBlocked({ query, primary, id })
      return
    }
    written.current = next.ids.length ? { ...next, text, promoted } : undefined
    setBlocked(undefined)
    // showFilter clears the search. Write the composed query last, in the
    // same event, leaving the selected notebook or workspace in place.
    if (primary) showFilter(null)
    else if (!inView && visible) showFilter(visible)
    edit(text)
  })
  return { ids, toggle, blocked: blocked?.id }
}
