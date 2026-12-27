import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import './codeLanguageDialog.css'
import { fuzzyRank } from '../../../core/fuzzy'
import { useLocale } from '../liveLocale'
import { fieldStep } from '../Picker'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { isImeKey } from '../ime'
import { useModalDialog } from '../modalDialog'
import { languageOptions, type FenceLanguage } from './codeBlocks'

// Multi-word names are not fence words, but they should still be searchable.
const names = languageOptions('').filter((item) => item.name.includes(' '))

/** One row per language. Prefer the name over an incidental alias (XML over RSS),
 * except for an alias already in the note or specifically searched for. */
function options(current: string, query: string, none: string) {
  const byName = new Map<string, FenceLanguage>()
  for (const option of languageOptions(query)) {
    const previous = byName.get(option.name)
    if (
      !previous ||
      (!query &&
        previous.alias !== current &&
        (option.alias === current || option.alias === option.name.toLowerCase()))
    )
      byName.set(option.name, option)
  }
  if (query) {
    for (const { item } of fuzzyRank(query, names, (option) => option.name))
      if (!byName.has(item.name)) byName.set(item.name, item)
  }
  const shown = [...byName.values()]
  if (!query) shown.sort((a, b) => a.name.localeCompare(b.name, 'en'))
  if (
    !query &&
    current &&
    current.length <= 32 &&
    !shown.some((option) => option.alias === current)
  )
    shown.unshift({ alias: current, name: current })
  if (!query) shown.unshift({ alias: '', name: none })
  return shown
}

export function CodeLanguageDialog(props: {
  current: string
  choose: (alias: string) => boolean
  close: () => void
}) {
  useLocale()
  const id = useId()
  const current = props.current.toLowerCase()
  const dialog = useModalDialog({ onCancel: props.close, returnFocus: 'none', followClose: true })
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<number>()
  const [stale, setStale] = useState(false)
  const none = t('editor.noLanguage')
  const matches = useMemo(() => options(current, query.trim(), none), [current, query, none])
  const index = active ?? matches.findIndex((option) => option.alias === current)
  const rowId = (at: number) => id + '-' + at
  const activeId = matches[index] ? rowId(index) : undefined
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])
  const pick = (alias: string) => {
    if (stale) return
    if (alias === current || props.choose(alias)) props.close()
    else setStale(true)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(event.nativeEvent)) return
    const next = fieldStep(event.key, index, matches.length)
    if (next !== undefined) {
      event.preventDefault()
      if (next >= 0) setActive(next)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const choice = matches[index]
      if (choice && !event.repeat) pick(choice.alias)
    }
  }
  return (
    <dialog
      {...dialog}
      className="sheet code-language-picker"
      aria-label={t('editor.codeLanguage')}
    >
      <h2 className="sheet-title">{t('editor.codeLanguage')}</h2>
      {stale ? (
        <p className="sheet-error" role="alert">
          {t('editor.codeChanged')}
        </p>
      ) : (
        <>
          <input
            className="pick-filter"
            role="combobox"
            aria-label={t('editor.codeSearch')}
            placeholder={t('editor.codeSearch')}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            aria-expanded="true"
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(e.target.value.trim() ? 0 : undefined)
            }}
            onKeyDown={onKeyDown}
          />
          <ul className="pick-list" id={id} role="listbox" aria-label={t('editor.codeLanguage')}>
            {matches.map(({ alias, name }, i) => (
              <li
                className="pick-row"
                role="option"
                key={alias}
                id={rowId(i)}
                aria-selected={i === index}
                aria-checked={current === alias}
                onMouseMove={() => setActive(i)}
                onClick={() => pick(alias)}
              >
                <span className="pick-name">{name}</span>
                {current === alias ? <Icon name="check" size="sm" /> : null}
                {alias && alias !== name ? <code>{alias}</code> : null}
              </li>
            ))}
          </ul>
          {matches.length === 0 ? (
            <p role="status" className="sheet-detail">
              {t('noteInfo.noResults')}
            </p>
          ) : null}
        </>
      )}
      <div className="confirm-actions">
        <button type="button" className="button" onClick={props.close}>
          {t('dialog.cancel')}
        </button>
      </div>
    </dialog>
  )
}

export function openCodeLanguageDialog(current: string, choose: (value: string) => boolean) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return new Promise<void>((resolve) => {
    const close = () =>
      queueMicrotask(() => {
        root.unmount()
        host.remove()
        resolve()
      })
    root.render(<CodeLanguageDialog current={current} choose={choose} close={close} />)
  })
}
