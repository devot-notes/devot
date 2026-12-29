import { COMMANDS } from '../commands/registry'
import { localStore } from '../localStore'
import type { PaletteEntry, PaletteGroup } from './results'

const KEY = 'devot.palette.pins.v1'
// Only stable built-in command IDs may persist. Labels, queries, paths and note
// identifiers stay in memory and handlers are always resolved in this window.
const known: ReadonlySet<string> = new Set(
  COMMANDS.filter((c) => !('palette' in c && c.palette === false)).map((c) => c.id),
)
export function readPins(): string[] {
  try {
    const raw = localStore()?.getItem(KEY)
    if (!raw || raw.length > 32000) return []
    const saved: unknown = JSON.parse(raw)
    return Array.isArray(saved)
      ? [...new Set(saved.filter((id): id is string => typeof id === 'string' && known.has(id)))]
      : []
  } catch {
    return []
  }
}
export function savePins(pins: readonly string[]) {
  try {
    const store = localStore()
    if (!store) return false
    const ids = pins.filter((id) => known.has(id))
    if (ids.length) store.setItem(KEY, JSON.stringify(ids))
    else store.removeItem(KEY)
    return true
  } catch {
    return false
  }
}
export function withPins(
  groups: PaletteGroup[],
  commands: readonly PaletteEntry[],
  pins: readonly string[],
): PaletteGroup[] {
  if (!pins.length) return groups
  const available = new Map(commands.map((c) => [c.id, c]))
  const results = pins.flatMap((id) => {
    const c = available.get(id)
    return c ? [{ ...c, ranges: [] }] : []
  })
  return results.length ? [{ kind: 'command', results }, ...groups] : groups
}
