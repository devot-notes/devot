import { useRef, useState } from 'react'
import { t } from '../i18n'
import { isImeKey } from '../ime'
import { pageDestination } from './controls'

export function PageControl({
  page,
  total,
  go,
}: {
  page: number
  total: number
  go: (number: number) => void
}) {
  const restore = useRef(false)
  const [value, setValue] = useState<string>()
  const destination = value === undefined ? undefined : pageDestination(value, total)
  if (value === undefined)
    return (
      <button
        ref={(button) => {
          if (button && restore.current) {
            restore.current = false
            button.focus()
          }
        }}
        type="button"
        className="pdf-page-number"
        title={t('pdf.goTo')}
        aria-label={t('pdf.goTo')}
        onClick={() => setValue(String(page))}
      >
        {page} / {total}
      </button>
    )
  return (
    <input
      ref={(input) => {
        if (input && document.activeElement !== input) {
          input.focus()
          input.select()
        }
      }}
      className="find-field pdf-jump"
      aria-label={t('pdf.goTo')}
      value={value}
      inputMode="numeric"
      maxLength={8}
      aria-invalid={!destination || undefined}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => setValue(undefined)}
      onKeyDown={(e) => {
        if (isImeKey(e.nativeEvent)) return
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.stopPropagation()
          e.preventDefault()
          if (e.key === 'Enter' && !destination) return
          restore.current = true
          setValue(undefined)
          if (e.key === 'Enter' && destination) go(destination)
        }
      }}
    />
  )
}
