import {
  forwardRef,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type Ref,
} from 'react'
import { groupedDraft, replaceFilter, searchPlan } from '../../core/search'
import type { BookRecord, TagRecord } from '../../core/storage'
import type { MenuPoint } from './contextMenu'
import { closingRef } from './closing'
import { format, t } from './i18n'
import { Icon } from './icons/Icon'
import type { IconName } from './icons/symbols'
import { isImeKey } from './ime'
import { FilterDone } from './ListHeader'
import { fieldStep, usePickerOpen } from './Picker'
import {
  applySearchSuggestion,
  backspaceSearchPill,
  composeSearchValue,
  removeSearchPill,
  searchSuggestions,
  splitSearchPills,
  type SearchPill,
  type SearchSuggestion,
} from './searchPills'
import { tagColorStyle } from './tagColorStyle'
import { TagDot } from './TagDot'
import { useLocale } from './liveLocale'

const suggestionsCloseRef = closingRef('scale', 'search-suggestions')
const helpCloseRef = closingRef('scale', 'search-help')

function mergeInputRef(
  local: RefObject<HTMLInputElement | null>,
  forwarded: Ref<HTMLInputElement>,
) {
  return (node: HTMLInputElement | null) => {
    local.current = node
    if (typeof forwarded === 'function') forwarded(node)
    else if (forwarded) forwarded.current = node
  }
}

interface ComposingState {
  baseValue: string
  pills: readonly SearchPill[]
  draft: string
}

/**
 * The toolbar search field. Completed filter qualifiers in `value` render as removable pills ahead
 * of the text input while remaining bidirectionally synced with `value`. Typing a filter qualifier
 * opens a keyboard-navigable suggestion popover; Escape dismisses the popover or syntax help
 * before clearing `value`.
 */
export const SearchField = forwardRef<
  HTMLInputElement,
  {
    value: string
    onChange: (query: string) => void
    onClear: () => void
    onSubmit?: (onResults: () => void) => boolean
    onNewSearch?: (() => void) | undefined
    onOptions?: ((at: MenuPoint) => void) | undefined
    placeholder: string
    icon?: IconName
    books?: readonly BookRecord[] | undefined
    tags?: readonly TagRecord[] | undefined
  }
>(function SearchField(
  {
    value,
    onChange,
    onClear,
    onSubmit,
    onOptions,
    onNewSearch,
    placeholder,
    icon = 'search',
    books,
    tags,
  },
  ref,
) {
  useLocale()
  const box = useRef<HTMLDivElement>(null)
  const helpButton = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const focusResults = useContext(FilterDone)
  const waiting = useRef(false)
  const cancelReturn = () => {
    waiting.current = false
  }
  const submit = () => {
    waiting.current =
      onSubmit?.(() => {
        if (waiting.current && document.activeElement === inputRef.current) focusResults()
        cancelReturn()
      }) ?? false
    return waiting.current
  }
  const pillsRef = useRef<HTMLSpanElement | null>(null)
  const pendingCaret = useRef<number | null>(null)
  const prevPillCount = useRef(0)
  const [helpOpen, setHelpOpen] = usePickerOpen(box)
  const [Examples, setExamples] = useState<typeof import('./SearchExamples').SearchExamples>()
  // Keep the help shell and Escape available even while loading. A failed
  // chunk can retry the next time the user opens help.
  useEffect(() => {
    if (!helpOpen || Examples) return
    void import('./SearchExamples').then(
      (module) => setExamples(() => module.SearchExamples),
      () => console.warn('W_SEARCH_EXAMPLES_LOAD_FAILED'),
    )
  }, [helpOpen, Examples])
  const [focused, setFocused] = useState(false)
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState<{ key: string; id: string }>()
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [composing, setComposing] = useState<ComposingState | null>(null)
  const listId = useId()
  const inputId = useId()

  const split = useMemo(() => splitSearchPills(value, { books, tags }), [value, books, tags])
  // Deriving active composition against `baseValue === value` discards stale preedit on external resets.
  const activeComposition = composing !== null && composing.baseValue === value ? composing : null
  const isComposing = activeComposition !== null
  const pills = activeComposition ? activeComposition.pills : split.pills
  const draft = activeComposition ? activeComposition.draft : split.draft

  useLayoutEffect(() => {
    if (pills.length > prevPillCount.current && pillsRef.current) {
      pillsRef.current.scrollLeft = pillsRef.current.scrollWidth
    }
    prevPillCount.current = pills.length
    if (pendingCaret.current === null || !inputRef.current) return
    const nextAt = Math.min(pendingCaret.current, draft.length)
    pendingCaret.current = null
    inputRef.current.setSelectionRange(nextAt, nextAt)
    setCaret(nextAt)
  }, [pills.length, draft])

  const effectiveCaret = Math.min(caret, draft.length)
  const match = useMemo(
    () =>
      focused && !helpOpen && !isComposing
        ? searchSuggestions(draft, effectiveCaret, { books, tags }, pills.length)
        : { start: 0, end: 0, items: [] },
    [focused, helpOpen, isComposing, draft, effectiveCaret, books, tags, pills.length],
  )
  const dismissKey = `${draft}\0${effectiveCaret}`
  const openSuggestions = !isComposing && dismissedKey !== dismissKey && match.items.length > 0
  // A refresh can reorder suggestions. Keep the chosen identity, and don't
  // silently accept its replacement if the chosen tag or notebook disappeared.
  const activeIndex =
    active?.key === dismissKey ? match.items.findIndex((item) => item.id === active.id) : 0
  const optionId = (i: number) => `${listId}-${i}`
  const activeOption = openSuggestions && activeIndex >= 0 ? optionId(activeIndex) : undefined
  useLayoutEffect(() => {
    if (activeOption)
      document.getElementById(activeOption)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeOption])

  const acceptSuggestion = (suggestion: SearchSuggestion) => {
    const grouped = Boolean(groupedDraft(draft, true))
    const nextValue = applySearchSuggestion(pills, draft, match, suggestion)
    const nextSplit = splitSearchPills(nextValue, { books, tags })
    setComposing(null)
    const unchanged = nextSplit.draft === draft && nextSplit.pills.length === pills.length
    let nextCaret = nextSplit.draft.length
    if (unchanged) {
      nextCaret = effectiveCaret
    } else if (grouped) {
      const replaced = replaceFilter(
        draft,
        match.start,
        match.end,
        suggestion.clause,
        searchPlan(draft).branches.length > 1,
      )
      const prefix =
        nextSplit.pills.length === 0 && pills.length > 0
          ? Math.max(0, nextSplit.draft.length - replaced.length)
          : 0
      nextCaret = Math.min(prefix + match.start + suggestion.clause.length, nextSplit.draft.length)
    }
    setDismissedKey(unchanged || grouped ? `${nextSplit.draft}\0${nextCaret}` : null)
    setActive(undefined)
    pendingCaret.current = unchanged ? null : nextCaret
    onChange(nextValue)
    inputRef.current?.focus()
  }

  const removePill = (pill: SearchPill, fromKeyboard: boolean) => {
    const nextValue = removeSearchPill(value, pill)
    setComposing(null)
    setDismissedKey(null)
    onChange(nextValue)
    if (fromKeyboard || focused) inputRef.current?.focus()
  }

  const clearAll = () => {
    setComposing(null)
    setDismissedKey(null)
    setActive(undefined)
    onClear()
  }

  const pillPrefix = (pill: SearchPill) => {
    const key = pill.label ? (pill.field === 'bookId' ? 'in' : 'tag') : pill.key
    return `${pill.negate ? '-' : ''}${key}${key === '#' ? '' : ':'}`
  }

  return (
    <div
      ref={box}
      className="search-field-box"
      // Escape closes the syntax list or autocomplete popover before anything clears the search.
      onPointerDownCapture={cancelReturn}
      onKeyDownCapture={(e) => {
        cancelReturn()
        if (e.key !== 'Escape' || isImeKey(e.nativeEvent)) return
        if (openSuggestions) {
          e.preventDefault()
          e.stopPropagation()
          setDismissedKey(dismissKey)
          return
        }
        if (!helpOpen) return
        e.preventDefault()
        e.stopPropagation()
        setHelpOpen(false)
        if (!(e.target instanceof HTMLInputElement)) helpButton.current?.focus()
      }}
      onBlur={(e) => {
        cancelReturn()
        if (e.currentTarget.contains(e.relatedTarget)) return
        if (activeComposition !== null) {
          const next = composeSearchValue(activeComposition.pills, activeComposition.draft)
          setComposing(null)
          if (next !== value) onChange(next)
        }
        setActive(undefined)
        setFocused(false)
        if (helpOpen) setHelpOpen(false)
      }}
    >
      <label htmlFor={inputId} className="search-field">
        {value || draft ? null : (
          <span className="search-icon">
            <Icon name={icon} size="sm" />
          </span>
        )}
        {pills.length > 0 ? (
          <span
            ref={pillsRef}
            className="search-pills"
            role="list"
            aria-label={t('search.filters')}
          >
            {pills.map((pill) => (
              <span
                key={pill.id}
                role="listitem"
                className="search-pill"
                style={pill.tagColor ? tagColorStyle(pill.tagColor) : undefined}
                dir="auto"
              >
                {pill.tagColor ? (
                  <TagDot color={pill.tagColor} name={pill.label ?? pill.value} />
                ) : null}
                <span className="search-pill-key">{pillPrefix(pill)}</span>
                <span className="search-pill-label" title={pill.label ?? pill.value}>
                  {pill.label ?? pill.value}
                </span>
                <button
                  type="button"
                  className="search-pill-remove"
                  aria-label={format(t('search.removeFilter'), {
                    filter: pill.label ? pillPrefix(pill) + pill.label : pill.raw,
                  })}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    removePill(pill, e.detail === 0)
                  }}
                >
                  <Icon name="tag.remove" size="xs" />
                </button>
              </span>
            ))}
          </span>
        ) : null}
        <input
          id={inputId}
          ref={mergeInputRef(inputRef, ref)}
          type="search"
          // Queries are not prose: no autocorrect, capitalisation or spelling marks.
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label={t('search.label')}
          aria-controls={openSuggestions ? listId : undefined}
          aria-activedescendant={activeOption}
          placeholder={pills.length > 0 ? '' : placeholder}
          value={draft}
          onFocus={(e) => {
            setFocused(true)
            setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)
          }}
          onSelect={(e) => {
            setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length)
          }}
          onCompositionStart={(e) => {
            cancelReturn()
            setComposing({ baseValue: value, pills, draft: e.currentTarget.value })
          }}
          onCompositionEnd={(e) => {
            const fixedPills = activeComposition ? activeComposition.pills : pills
            const committed = e.currentTarget.value
            const nextValue = composeSearchValue(fixedPills, committed)
            const nextSplit = splitSearchPills(nextValue, { books, tags })
            setComposing(null)
            setFocused(true)
            setDismissedKey(null)
            setActive(undefined)
            if (nextSplit.pills.length > fixedPills.length) {
              pendingCaret.current = nextSplit.draft.length
            } else {
              setCaret(e.currentTarget.selectionStart ?? committed.length)
            }
            onChange(nextValue)
          }}
          onChange={(e) => {
            const nextDraft = e.target.value
            const nextCaret = e.target.selectionStart ?? nextDraft.length
            const eventComposing = (e.nativeEvent as { isComposing?: boolean }).isComposing === true
            setFocused(true)
            setCaret(nextCaret)
            if (activeComposition !== null || eventComposing) {
              const fixedPills = activeComposition ? activeComposition.pills : pills
              setComposing({ baseValue: value, pills: fixedPills, draft: nextDraft })
              return
            }
            setDismissedKey(null)
            setActive(undefined)
            onChange(composeSearchValue(pills, nextDraft))
          }}
          onKeyDown={(e) => {
            if (isComposing || isImeKey(e.nativeEvent)) return
            const { key } = e
            const commandKey = e.metaKey || e.ctrlKey || e.altKey
            if ((key === 'Enter' || key === 'Tab') && !commandKey && !e.shiftKey) {
              const chosen = openSuggestions && match.items[activeIndex]
              if (chosen || (key === 'Enter' && submit())) {
                e.preventDefault()
                e.stopPropagation()
                if (chosen) acceptSuggestion(chosen)
                return
              }
            }
            if (openSuggestions && !commandKey && !e.shiftKey) {
              const next = fieldStep(key, activeIndex, match.items.length)
              if (next !== undefined) {
                e.preventDefault()
                e.stopPropagation()
                if (next >= 0) setActive({ key: dismissKey, id: match.items[next]!.id })
                return
              }
            }
            if (
              key === 'Backspace' &&
              !commandKey &&
              pills.length > 0 &&
              e.currentTarget.selectionStart === 0 &&
              e.currentTarget.selectionEnd === 0
            ) {
              e.preventDefault()
              const nextValue = backspaceSearchPill(value, pills, draft)
              const nextSplit = splitSearchPills(nextValue, { books, tags })
              pendingCaret.current = draft === '' ? nextSplit.draft.length : 0
              setDismissedKey(null)
              onChange(nextValue)
              return
            }
            if (key === 'Escape') {
              e.preventDefault()
              clearAll()
            }
          }}
        />
        {value ? (
          <button
            type="button"
            className="search-clear"
            aria-label={t('search.clear')}
            // Pressing it must not pull focus out of the field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={clearAll}
          >
            <Icon name="tag.remove" size="sm" />
          </button>
        ) : null}
        {value.trim() && onOptions ? (
          <button
            type="button"
            className="search-options-button"
            aria-label={t('search.options')}
            title={t('search.options')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              const button = e.currentTarget.getBoundingClientRect()
              onOptions({ x: button.left, y: button.bottom })
            }}
          >
            <Icon name="more.horizontal" size="sm" />
          </button>
        ) : null}
        <button
          ref={helpButton}
          type="button"
          className="search-help-button"
          aria-label={t('search.help')}
          aria-expanded={helpOpen}
          aria-controls="search-help"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setHelpOpen((open) => !open)}
        >
          {t('search.help.button')}
        </button>
      </label>
      {openSuggestions ? (
        <ul
          ref={suggestionsCloseRef}
          id={listId}
          className="tag-suggestions search-suggestions"
          role="listbox"
          aria-label={t('search.suggestions')}
        >
          {match.items.map((item, i) => (
            <li
              key={item.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === activeIndex}
              className={`tag-suggestion search-suggestion${item.status ? ` status-${item.status}` : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => i !== activeIndex && setActive({ key: dismissKey, id: item.id })}
              onClick={() => acceptSuggestion(item)}
            >
              {item.tagColor ? <TagDot color={item.tagColor} name={item.label} /> : null}
              {!item.tagColor && item.icon ? <Icon name={item.icon} size="sm" /> : null}
              <span className="picker-name" title={item.label}>
                <span className="search-suggestion-prefix">{item.prefix}</span>
                {item.label}
              </span>
              {item.detail ? <span className="search-suggestion-detail">{item.detail}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {helpOpen ? (
        <div
          ref={helpCloseRef}
          id="search-help"
          className="search-help"
          role="dialog"
          aria-label={t('search.help')}
          // Focusable, so a click in it keeps the box's focus.
          tabIndex={-1}
        >
          {onNewSearch ? (
            <p className="search-help-intro">
              <button
                type="button"
                className="button"
                aria-haspopup="dialog"
                onClick={() => {
                  setHelpOpen(false)
                  helpButton.current?.focus()
                  onNewSearch()
                }}
              >
                {t('search.newSaved')}
              </button>
            </p>
          ) : null}
          <p className="search-help-intro">{t('search.help.intro')}</p>
          {Examples ? <Examples /> : null}
        </div>
      ) : null}
    </div>
  )
})
