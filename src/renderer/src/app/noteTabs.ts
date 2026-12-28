import { sizes } from '../theme/tokens'
import { UUID_V7 } from '../../../core/ids'
import { isRecord } from '../../../core/isRecord'
import { localStore, type KeyValue } from '../localStore'

export const MAX_TABS = 12
export interface Tabs {
  ids: string[]
  active: string | undefined
  beside: string | undefined
}
export const emptyTabs = (): Tabs => ({ ids: [], active: undefined, beside: undefined })

/** Only explicit opens are kept. Following links and arrowing through lists share one temporary slot. */
export function visibleTabs(tabs: Tabs) {
  return tabs.active && !tabs.ids.includes(tabs.active) ? [...tabs.ids, tabs.active] : tabs.ids
}
export function keepTabs(tabs: Tabs, id: string) {
  const ids = [...new Set([...visibleTabs(tabs), id])]
  while (ids.length > MAX_TABS) {
    ids.splice(
      ids.findIndex((item) => item !== tabs.active && item !== tabs.beside && item !== id),
      1,
    )
  }
  return ids
}
export function moveTab(tabs: Tabs, from: string, to: string): Tabs {
  const ids = visibleTabs(tabs)
  const a = ids.indexOf(from)
  const b = ids.indexOf(to)
  if (a < 0 || b < 0 || a === b) return tabs
  const moved = [...ids]
  moved.splice(a, 1)
  moved.splice(b, 0, from)
  const retained = keepTabs(tabs, from)
  return { ...tabs, ids: moved.filter((id) => retained.includes(id)) }
}

export function reconcileTabs(
  tabs: Tabs,
  selected: string | undefined,
  allowed: (id: string) => boolean,
): Tabs {
  const valid = (id: string | undefined) => (id && allowed(id) ? id : undefined)
  const active = valid(selected) ?? valid(tabs.active)
  const ids = tabs.ids.filter(allowed)
  const beside = valid(tabs.beside)
  if (beside && active === beside && tabs.active !== active) {
    const previous = valid(tabs.active)
    return {
      ids: previous ? keepTabs({ ids, active, beside }, previous) : ids,
      active,
      beside: previous,
    }
  }
  return { ids, active, beside }
}

const validId = (value: unknown): value is string =>
  typeof value === 'string' && UUID_V7.test(value)
export function tabStore(
  label: string,
  workspace: string | undefined,
  storage: KeyValue | undefined = localStore(),
) {
  const key = 'devot.tabs.v1.' + label + '.' + (workspace ?? 'all')
  return {
    key,
    load(): Tabs {
      try {
        const parsed: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
        if (isRecord(parsed) && Array.isArray(parsed['ids'])) {
          const ids = [...new Set(parsed['ids'].slice(0, MAX_TABS).filter(validId))]
          const active = parsed['active']
          const beside = parsed['beside']
          return {
            ids,
            active: validId(active) ? active : undefined,
            beside: validId(beside) && ids.includes(beside) ? beside : undefined,
          }
        }
      } catch {
        // Storage can be unavailable or incomplete after a crash.
      }
      return emptyTabs()
    },
    save(tabs: Tabs) {
      try {
        if (tabs.ids.length) storage?.setItem(key, JSON.stringify(tabs))
        else storage?.removeItem(key)
      } catch {
        // Tabs are window preferences. A full store must never stop editing.
      }
    },
  }
}

/** A narrow board can leave less than two minimum panes. Three columns keep their reading width and scroll together. */
export function referenceWidth(width: number, inspectorWidth: number, split: boolean) {
  const available = Math.max(0, width - inspectorWidth)
  const pane = parseFloat(sizes['size.pane-min-width'])
  const min =
    split || inspectorWidth || !available ? pane : Math.min(pane, Math.floor(available / 2))
  const max = Math.max(min, available - min * (split ? 2 : 1))
  return { min, max, default: Math.max(min, Math.round(available / (split ? 3 : 2))) }
}
