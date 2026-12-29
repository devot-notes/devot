import { useEffect, useMemo, useState } from 'react'
import { TEMPLATES_BOOK_ID } from '../../../core/books'
import { useKept } from '../stable'
import type { ViewState } from './useLibraryView'
import { keepTabs, moveTab, reconcileTabs, tabStore, visibleTabs, type Tabs } from './noteTabs'

export function useNoteTabs(
  label: string,
  view: ViewState,
  selected: string | undefined,
  ready: boolean,
  select: (id: string) => Promise<boolean>,
  closeNote: () => Promise<void>,
) {
  const scope = view.workspaceNode?.id
  const store = useMemo(() => tabStore(label, scope), [label, scope])
  const [state, setState] = useState(() => ({ store, tabs: store.load() }))
  const base = state.store === store ? state.tabs : store.load()
  const enabled = ready && !view.inTrash && !view.inTemplates && !view.multiIds
  const allowed = (id: string) => {
    const note = view.liveById.get(id)
    return (
      !!note &&
      note.bookId !== TEMPLATES_BOOK_ID &&
      (!scope || (note.bookId !== null && !!view.workspaceIds?.has(note.bookId)))
    )
  }
  const tabs = useKept(
    enabled && base.ids.length ? reconcileTabs(base, selected, allowed) : base,
    (a, b) =>
      a.active === b.active &&
      a.beside === b.beside &&
      a.ids.length === b.ids.length &&
      a.ids.every((id, i) => id === b.ids[i]),
  )
  if (state.store !== store || tabs !== state.tabs) setState({ store, tabs })
  useEffect(() => {
    if (enabled) store.save(tabs)
  }, [enabled, store, tabs])
  const update = (next: Tabs) => {
    setState((current) => (current.store === store ? { store, tabs: next } : current))
  }
  const initial = tabs.ids.length
    ? tabs
    : { ...tabs, active: selected && allowed(selected) ? selected : undefined, beside: undefined }
  const openTab = async (id: string) => {
    if (!enabled || !allowed(id)) return
    if (id === selected || (await select(id))) update({ ...initial, ids: keepTabs(initial, id) })
  }
  const openBeside = (id: string) => {
    if (!enabled || !allowed(id)) return
    const ids = keepTabs(initial, id)
    const beside = id === selected ? (ids.find((n) => n !== id) ?? id) : id
    update({ ...initial, ids, beside })
    if (!selected) void select(id)
  }
  const ids = visibleTabs(tabs)
  const close = async (id: string) => {
    const index = ids.indexOf(id)
    if (index < 0) return
    const next = ids[index + 1] ?? ids[index - 1]
    if (id === selected && next && !(await select(next))) return
    if (id === selected && !next) await closeNote()
    const rest = tabs.ids.filter((item) => item !== id)
    update({
      ids: rest,
      active: id === selected ? next : tabs.active,
      beside:
        tabs.beside === id || (id === selected && tabs.beside === next) ? undefined : tabs.beside,
    })
  }
  const show = enabled && tabs.ids.length > 0
  return {
    enabled,
    key: store.key,
    notes: show ? ids.flatMap((id) => view.liveById.get(id) ?? []) : [],
    reference:
      show && tabs.beside && tabs.beside !== selected ? view.liveById.get(tabs.beside) : undefined,
    temporary: show && selected && !tabs.ids.includes(selected) ? selected : undefined,
    pending: show && tabs.beside === selected && !!selected,
    openTab,
    openBeside,
    close,
    activate: (id: string) => {
      if (allowed(id) && id !== selected) void select(id)
    },
    move: (from: string, to: string) => update(moveTab(tabs, from, to)),
    closeReference: () => update({ ...tabs, beside: undefined }),
  }
}
export type NoteTabs = ReturnType<typeof useNoteTabs>
