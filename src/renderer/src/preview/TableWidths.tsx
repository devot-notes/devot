import { memo, useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { sameItems } from '../../../core/arrays'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { useLocale } from '../liveLocale'
import { UI_ATTRIBUTE } from './dom'
import { updateWideTables } from './targets'

const WidthButton = memo(function WidthButton() {
  useLocale()
  const [expanded, setExpanded] = useState(false)
  const label = t(expanded ? 'preview.restoreTableWidth' : 'preview.expandTable')
  return (
    <button
      type="button"
      className="preview-table-width"
      {...{ [UI_ATTRIBUTE]: '' }}
      aria-expanded={expanded}
      aria-label={label}
      title={label}
      onClick={() => setExpanded(!expanded)}
    >
      <Icon name={expanded ? 'mode.focus.exit' : 'mode.focus'} size="sm" />
    </button>
  )
})

// Keep the button with its header as other tables are inserted or removed.
const keys = new WeakMap<HTMLTableCellElement, string>()
let nextKey = 0
export function useTableWidths() {
  const [headers, setHeaders] = useState<HTMLTableCellElement[]>([])
  const measureTables = useCallback((...args: Parameters<typeof updateWideTables>) => {
    const next = updateWideTables(...args)
    for (const header of next) {
      if (!keys.has(header)) keys.set(header, String(++nextKey))
    }
    setHeaders((current) => (sameItems(current, next) ? current : next))
  }, [])
  const tableControls = headers.map((header) =>
    createPortal(<WidthButton />, header, keys.get(header)),
  )
  return { measureTables, tableControls }
}
