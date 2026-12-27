import { formatNumber } from './format'
import { Icon } from './icons/Icon'
import { currentLocale, format, t, type MessageKey } from './i18n'
import { isImeKey } from './ime'
import { Select } from './Select'
import './historyReview.css'

export function HistoryFilter(props: {
  text: string
  onSearch: (text: string) => void
  kind: string
  options: readonly (readonly [string, MessageKey])[]
  onPick: (kind: string) => void
  label: string
  onDown: () => void
  busy?: boolean
}) {
  return (
    <div className="history-filter">
      <input
        type="search"
        className="pick-filter"
        aria-label={props.label}
        placeholder={props.label}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        disabled={props.busy}
        value={props.text}
        onChange={(event) => props.onSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || isImeKey(event.nativeEvent)) return
          event.preventDefault()
          props.onDown()
        }}
      />
      <Select
        aria-label={t('history.type')}
        value={props.kind}
        disabled={props.busy}
        onChange={(event) => props.onPick(event.target.value)}
      >
        {props.options.map(([key, label]) => (
          <option key={key} value={key}>
            {t(label)}
          </option>
        ))}
      </Select>
    </div>
  )
}

export function HistorySteps({
  index,
  total,
  label,
  previous,
  next,
  onStep,
  busy,
}: {
  index: number
  total: number
  label: MessageKey
  previous: MessageKey
  next: MessageKey
  onStep: (index: number) => void
  busy?: boolean
}) {
  if (total <= 1) return null
  const locale = currentLocale()
  return (
    <div className="history-steps">
      <button
        type="button"
        className="tool tool-small"
        aria-label={t(previous)}
        title={t(previous)}
        onClick={() => onStep(index - 1)}
        disabled={busy || index === 0}
      >
        <Icon name="nav.back" size="sm" />
      </button>
      <span aria-live="polite">
        {format(t(label), {
          index: formatNumber(index + 1, locale),
          total: formatNumber(total, locale),
        })}
      </span>
      <button
        type="button"
        className="tool tool-small"
        aria-label={t(next)}
        title={t(next)}
        onClick={() => onStep(index + 1)}
        disabled={busy || index >= total - 1}
      >
        <Icon name="nav.forward" size="sm" />
      </button>
    </div>
  )
}
