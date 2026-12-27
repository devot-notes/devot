import { useState, type KeyboardEvent } from 'react'
import { isImeKey } from './ime'
import { pickerStep } from './Picker'

// Native buttons and summaries keep their own activation keys. Tab crosses
// the list in one step, even when a refresh moves the focused row.
export function useSheetRows(keys: readonly string[]) {
  const [focused, focus] = useState<string>()
  const tabStop = focused && keys.includes(focused) ? focused : keys[0]
  return (key: string) => ({
    'data-sheet-row': '',
    tabIndex: key === tabStop ? 0 : -1,
    onFocus: () => focus(key),
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        isImeKey(event.nativeEvent)
      )
        return
      const next = pickerStep(event.key, keys.indexOf(key), keys.length)
      if (next === undefined) return
      const list = event.currentTarget.closest('[data-sheet-list]')
      const row = list?.querySelectorAll<HTMLElement>('[data-sheet-row]')[next]
      if (!row) return
      event.preventDefault()
      row.focus()
    },
  })
}
