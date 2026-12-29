import { localDay, systemOffset } from '../../core/activity'
import { DAY_MS } from '../../core/time'

export function searchWords(text: string) {
  return text.normalize().toLowerCase().trim().split(/\s+/u).filter(Boolean)
}

/** Search only the summaries already on this device. No version bodies need reading. */
export function historySearchText(at: number, description: string) {
  const date = new Date(localDay(at, systemOffset) * DAY_MS).toISOString().slice(0, 10)
  return (date + ' ' + description).normalize().toLowerCase()
}
