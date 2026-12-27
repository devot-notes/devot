import { readPins, savePins, withPins } from './pins'
import { fieldStep } from '../Picker'
import {
  useEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { shortcutLabel } from '../commands/keys'
import { format, t, type MessageKey } from '../i18n'
import { Icon } from '../icons/Icon'
import { BookIcon } from '../BookIcon'
import { TagDot } from '../TagDot'
import { isImeKey } from '../ime'
import { searchPattern } from '../../../core/search'
import type { IconName } from '../icons/symbols'
import { Marked, MarkedRanges } from '../Marked'
import { createBodySearchController, type PaletteBodySearch } from './bodySearch'
import {
  escapeStep,
  lineOfQuery,
  mergeBodyMatches,
  paletteResults,
  ROOT,
  typeInto,
  type PaletteEntry,
  type PaletteKind,
  type PaletteSource,
  type PaletteState,
} from './results'
import { useModalDialog } from '../modalDialog'

/**
 * What picking a result does; `label` names it in the key hints. `run` may
 * return a promise that settles once the action is done (a note opened).
 */
export interface PaletteAction {
  label: string
  run: () => void | Promise<unknown>
}

/**
 * A result's actions: Return runs `primary`, Shift+Return `shift` and
 * Command+Return `meta` (the same with a click). A modifier with no action
 * of its own does nothing.
 */
export interface PaletteActions {
  primary: PaletteAction
  shift?: PaletteAction | undefined
  meta?: PaletteAction | undefined
}

interface Held {
  shift: boolean
  meta: boolean
}

const NO_MODIFIERS: Held = { shift: false, meta: false }

const isModified = (e: KeyboardEvent) => e.shiftKey || e.metaKey || e.ctrlKey || e.altKey

function chosen(actions: PaletteActions, held: Held): PaletteAction | undefined {
  if (held.meta) return actions.meta
  if (held.shift) return actions.shift
  return actions.primary
}

const GROUP_LABEL: Readonly<Record<PaletteKind, MessageKey>> = {
  command: 'palette.commands',
  book: 'palette.notebooks',
  tag: 'palette.tags',
  saved: 'sidebar.savedSearches',
  note: 'palette.notes',
  content: 'palette.matchingContent',
  outline: 'palette.outline',
  line: 'palette.line',
  source: 'palette.sources',
}

const ICON: Readonly<Record<PaletteKind, IconName>> = {
  command: 'terminal',
  book: 'notebook',
  tag: 'tag',
  saved: 'search',
  note: 'notes.all',
  content: 'notes.all',
  outline: 'outline',
  line: 'find.next',
  source: 'search',
}

const SOURCE_ICON: Readonly<Record<PaletteSource, IconName>> = {
  command: 'terminal',
  book: 'notebook',
  tag: 'tag',
  saved: 'search',
  outline: 'outline',
  line: 'find.next',
  note: 'notes.all',
}

const PLACEHOLDER: Readonly<Record<PaletteSource, MessageKey>> = {
  command: 'palette.placeholder.command',
  book: 'palette.placeholder.book',
  tag: 'palette.placeholder.tag',
  saved: 'palette.placeholder.saved',
  outline: 'palette.placeholder.outline',
  line: 'palette.placeholder.line',
  note: 'palette.placeholder.note',
}

const optionId = (i: number) => `palette-option-${i}`

/**
 * The command palette: one field over a list of sources, or over the results
 * of one source it is scoped to (a source's key and a space, or its row).
 * Arrow keys move through the results; Return runs the selected one, with
 * Shift or Command held its variant (the footer says what each does);
 * Escape steps back from a query to the scope, from the scope to the
 * sources, and then closes. `onClose` gives the keyboard back, then runs
 * the picked action (`picked`), if any, and sees to the keyboard once it is done.
 */
export function CommandPalette(props: {
  entries: Readonly<Record<Exclude<PaletteKind, 'outline'>, readonly PaletteEntry[]>>
  actions: (entry: PaletteEntry) => PaletteActions
  outlineMarkdown: string
  searchNotes?: PaletteBodySearch | undefined
  initialScope?: PaletteSource | undefined
  /** How many lines the open note has (Go to Line); 0 or none when no note is open. */
  lineCount?: number | undefined
  onClose: (picked?: () => void | Promise<unknown>) => void
}) {
  const { actions, searchNotes, onClose } = props
  const [outline, setOutline] = useState<PaletteEntry[]>([])
  useEffect(() => {
    if (!props.outlineMarkdown) return
    let current = true
    void import('./outlineEntries')
      .then(({ outlineEntries }) => {
        if (current) setOutline(outlineEntries(props.outlineMarkdown))
      })
      .catch(() => console.warn('W_PALETTE_OUTLINE_FAILED'))
    return () => {
      current = false
    }
  }, [props.outlineMarkdown])
  const entries = useMemo(() => ({ ...props.entries, outline }), [props.entries, outline])
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<PaletteState>(() =>
    props.initialScope ? { scope: props.initialScope, query: '' } : ROOT,
  )
  const [bodyMatches, setBodyMatches] = useState<readonly PaletteEntry[]>([])
  const bodyController = useRef<ReturnType<typeof createBodySearchController>>(null)
  const stateRef = useRef(state)
  const searchNotesRef = useRef(searchNotes)
  useInsertionEffect(() => {
    stateRef.current = state
    searchNotesRef.current = searchNotes
  })
  const hasSearch = Boolean(searchNotes)
  const [active, setActive] = useState(0)
  const [held, setHeld] = useState<Held>(NO_MODIFIERS)
  const dialog = useModalDialog({
    onCancel: () => stepBack(),
    // showModal focuses the dialog's first control, which is the Back button
    // when the palette opens scoped (Go to Line, the sidebar's search
    // buttons): the field keeps the keyboard.
    onOpen: () => input.current?.focus(),
  })

  // The modifiers held, for the footer; a window that loses the keyboard
  // forgets them.
  useEffect(() => {
    const track = (e: globalThis.KeyboardEvent) =>
      setHeld((now) =>
        now.shift === e.shiftKey && now.meta === e.metaKey
          ? now
          : { shift: e.shiftKey, meta: e.metaKey },
      )
    const reset = () => setHeld(NO_MODIFIERS)
    window.addEventListener('keydown', track)
    window.addEventListener('keyup', track)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', track)
      window.removeEventListener('keyup', track)
      window.removeEventListener('blur', reset)
    }
  }, [])

  useEffect(() => {
    if (!hasSearch) {
      bodyController.current = null
      return
    }
    const controller = createBodySearchController({
      search: (q) => (searchNotesRef.current ? searchNotesRef.current(q) : Promise.resolve([])),
      onResults: setBodyMatches,
    })
    bodyController.current = controller
    controller.update(stateRef.current)
    return () => {
      controller.reset()
      if (bodyController.current === controller) bodyController.current = null
    }
  }, [hasSearch])

  const [pins, setPins] = useState(readPins)
  const [temporary, setTemporary] = useState(false)
  const browsing = state.scope === null && !state.query.trim()
  const lineCount = props.lineCount ?? 0
  const syncGroups = useMemo(() => {
    if (browsing) return withPins(paletteResults(state, entries), entries.command, pins)
    if (state.scope !== 'line') return paletteResults(state, entries)
    const line = lineOfQuery(state.query, lineCount)
    const goTo: PaletteEntry[] =
      line === null
        ? []
        : [
            {
              kind: 'line',
              id: `line:${line}`,
              label: format(t('palette.goToLineN'), { line: String(line) }),
              line,
            },
          ]
    return paletteResults(state, { ...entries, line: goTo })
  }, [state, entries, lineCount, browsing, pins])
  const groups = useMemo(() => {
    if (!hasSearch) return syncGroups
    return mergeBodyMatches(syncGroups, bodyMatches)
  }, [hasSearch, syncGroups, bodyMatches])
  const results = groups.flatMap((g) => g.results)
  const starts = groups.map((_, i) =>
    groups.slice(0, i).reduce((sum, g) => sum + g.results.length, 0),
  )
  const list = useRef<HTMLDivElement>(null)
  const index = Math.min(active, results.length - 1)
  const current = results[index]
  const hints = current && current.kind !== 'source' ? actions(current) : undefined

  useEffect(() => {
    document.getElementById(optionId(index))?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const close = (picked?: () => void | Promise<unknown>) => {
    bodyController.current?.reset()
    // Closed first, so the keyboard can go back to the window.
    dialog.ref.current?.close()
    onClose(picked)
  }

  const change = (next: PaletteState) => {
    setState(next)
    bodyController.current?.update(next)
    setActive(0)
    if (list.current) list.current.scrollTop = 0
    input.current?.focus()
  }

  const pick = (entry: PaletteEntry, modifiers: Held) => {
    if (entry.kind === 'source') {
      if (!modifiers.shift && !modifiers.meta)
        change({ scope: entry.id as PaletteSource, query: '' })
      return
    }
    const action = chosen(actions(entry), modifiers)
    if (action) close(() => action.run())
  }

  const togglePin = (entry: PaletteEntry) => {
    if (entry.kind !== 'command') return
    const ids = temporary ? pins : readPins()
    const next = pins.includes(entry.id)
      ? ids.filter((id) => id !== entry.id)
      : [...ids.filter((id) => id !== entry.id), entry.id]
    setTemporary(!savePins(next))
    setPins(next)
    input.current?.focus()
  }
  const quickPins =
    browsing && !state.query && groups[0]?.kind === 'command' ? groups[0].results : undefined
  const stepBack = () => {
    const next = escapeStep(state)
    if (next === null) close()
    else change(next)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Keys that pick or confirm an input method's candidate are not ours.
    if (isImeKey(e.nativeEvent)) return
    if (quickPins && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      // Option changes the character on many keyboards. Use the physical
      // digit row and keep slots for currently unavailable commands.
      if (/^Digit[1-9]$/.test(e.code)) {
        const id = pins[Number(e.code.slice(-1)) - 1]
        if (id) e.preventDefault()
        const entry = quickPins.find((r) => r.id === id)
        if (entry && !e.repeat) pick(entry, NO_MODIFIERS)
        return
      }
      if (current?.kind === 'command' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        const to = index + (e.key === 'ArrowUp' ? -1 : 1)
        const other = quickPins[to]
        if (!other || e.repeat) return
        const next = temporary ? [...pins] : readPins()
        const left = next.indexOf(current.id)
        const right = next.indexOf(other.id)
        if (left < 0 || right < 0) return
        next[left] = other.id
        next[right] = current.id
        setTemporary(!savePins(next))
        setPins(next)
        setActive(to)
        return
      }
    }
    if (
      e.key === 'Enter' &&
      e.altKey &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      current?.kind === 'command'
    ) {
      e.preventDefault()
      if (!e.repeat) togglePin(current)
      return
    }
    const next = fieldStep(e.key, index, results.length)
    if (next !== undefined) {
      e.preventDefault()
      if (next >= 0) setActive(next)
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      if (current) pick(current, { shift: e.shiftKey, meta: e.metaKey })
    } else if (e.key === 'Tab' && !isModified(e) && current?.kind === 'source') {
      e.preventDefault()
      pick(current, NO_MODIFIERS)
    } else if (e.key === 'Backspace' && state.scope !== null && state.query === '') {
      e.preventDefault()
      change(ROOT)
    }
  }

  const actionHints: { keys: string; label: string; active?: boolean }[] = (() => {
    if (!current) return []
    if (current.kind === 'source') return [{ keys: 'Enter', label: t('palette.open') }]
    if (!hints) return []
    const items: { keys: string; label: string; active?: boolean }[] = [
      { keys: 'Enter', label: hints.primary.label },
    ]
    if (hints.shift) {
      items.push({
        keys: 'Shift+Enter',
        label: hints.shift.label,
        active: held.shift && !held.meta,
      })
    }
    if (hints.meta) {
      items.push({
        keys: 'Mod+Enter',
        label: hints.meta.label,
        active: held.meta,
      })
    }
    return items
  })()

  const scope = state.scope
  const placeholder = scope === null ? t('palette.placeholder') : t(PLACEHOLDER[scope])
  const showHeaders = scope === null
  const groupName = (kind: PaletteKind) =>
    browsing && kind === 'command' ? t('palette.pinned') : t(GROUP_LABEL[kind])
  const pinned = current?.kind === 'command' && pins.includes(current.id)
  const showTabHint = current?.kind === 'source'

  return (
    <dialog
      {...dialog}
      className="palette"
      aria-label={t('command.palette')}
      // A click on the backdrop lands on the dialog itself, as do clicks on
      // its padding: only one outside its box closes it.
      onClick={(e: MouseEvent) => {
        const box = dialog.ref.current?.getBoundingClientRect()
        if (e.target !== dialog.ref.current || !box) return
        const inside =
          e.clientX >= box.left &&
          e.clientX <= box.right &&
          e.clientY >= box.top &&
          e.clientY <= box.bottom
        if (!inside) close()
      }}
    >
      <div className="palette-field">
        {scope === null ? (
          <span className="palette-lead">
            <Icon name="search" size="md" />
          </span>
        ) : (
          <button
            type="button"
            className="palette-lead palette-back"
            aria-label={t('palette.back')}
            title={t('palette.back')}
            // The field keeps the keyboard.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => change(ROOT)}
          >
            <Icon name="nav.back" size="md" />
          </button>
        )}
        <input
          ref={input}
          className="palette-input"
          type="text"
          role="combobox"
          aria-label={t('command.palette')}
          placeholder={placeholder}
          aria-expanded="true"
          aria-controls="palette-results"
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(index) : undefined}
          aria-describedby="palette-keys"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus
          value={state.query}
          onChange={(e) => {
            const next = typeInto(state, e.target.value)
            setState(next)
            bodyController.current?.update(next)
            setActive(0)
            if (list.current) list.current.scrollTop = 0
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        ref={list}
        id="palette-results"
        className="palette-results"
        role="listbox"
        aria-label={t('palette.results')}
      >
        {groups.map((group, g) => (
          <div key={group.kind} role="group" aria-label={groupName(group.kind)}>
            {showHeaders || group.kind === 'content' ? (
              <div className="palette-group" aria-hidden="true">
                {groupName(group.kind)}
              </div>
            ) : null}
            {group.results.map((r, j) => {
              const i = (starts[g] ?? 0) + j
              const slot = quickPins === group.results ? pins.indexOf(r.id) + 1 : 0
              const key = slot && slot <= 9 ? 'Alt+' + slot : undefined
              return (
                <div
                  key={`${r.kind}:${r.id}`}
                  id={optionId(i)}
                  className={
                    r.kind === 'content' ? 'palette-row palette-row-content' : 'palette-row'
                  }
                  role="option"
                  aria-keyshortcuts={key}
                  aria-selected={i === index}
                  style={
                    r.kind === 'outline' && r.depth
                      ? ({ '--palette-depth': r.depth } as CSSProperties)
                      : undefined
                  }
                  onMouseMove={() => i !== index && setActive(i)}
                  onClick={(e) =>
                    r.kind === 'command' &&
                    (e.altKey ||
                      (e.target instanceof Element && e.target.closest('.palette-pin-target')))
                      ? togglePin(r)
                      : pick(r, { shift: e.shiftKey, meta: e.metaKey })
                  }
                >
                  {r.bookIcon ? (
                    <BookIcon icon={r.bookIcon.icon} color={r.bookIcon.color} size="sm" />
                  ) : r.tagColor ? (
                    <span className="tag-dot-box">
                      <TagDot color={r.tagColor} name={r.label} />
                    </span>
                  ) : (
                    <Icon
                      name={
                        r.kind === 'source'
                          ? SOURCE_ICON[r.id as PaletteSource]
                          : r.kind === 'outline'
                            ? r.level === 0
                              ? 'format.taskList'
                              : 'format.heading'
                            : ICON[r.kind]
                      }
                      size="sm"
                    />
                  )}
                  {r.kind === 'content' ? (
                    <>
                      <span className="palette-label palette-content-line" dir="auto">
                        <span className="palette-content-title">{r.label}</span>
                        {r.excerpt ? (
                          <span className="palette-excerpt">
                            <Marked
                              text={r.excerpt}
                              pattern={searchPattern(r.highlightTerms ?? [])}
                            />
                          </span>
                        ) : null}
                      </span>
                      {r.detail ? <span className="palette-badge">{r.detail}</span> : null}
                    </>
                  ) : (
                    <span
                      className={`palette-label${r.kind === 'command' ? ' palette-command' : ''}${r.done ? ' palette-done' : ''}`}
                      dir="auto"
                    >
                      <MarkedRanges text={r.label} ranges={r.ranges} />
                      {r.description ? (
                        <span className="palette-description">{r.description}</span>
                      ) : null}
                      {r.detail ? <span className="palette-detail">{r.detail}</span> : null}
                    </span>
                  )}
                  {r.kind === 'command' && (
                    <span
                      className="palette-pin-target"
                      data-pinned={pins.includes(r.id) || undefined}
                      aria-hidden="true"
                      title={t(pins.includes(r.id) ? 'palette.unpin' : 'palette.pin')}
                    >
                      <Icon name="notes.pinned" size="sm" />
                    </span>
                  )}
                  {key ? (
                    <kbd className="palette-key">{shortcutLabel(key)}</kbd>
                  ) : r.shortcut ? (
                    <kbd className="palette-key">{r.shortcut}</kbd>
                  ) : null}
                </div>
              )
            })}
          </div>
        ))}
      </div>
      {results.length === 0 ? (
        <p className="palette-empty">
          {scope === 'outline' && state.query.trim() === ''
            ? t('palette.noOutline')
            : scope === 'line'
              ? lineCount > 0
                ? format(t('palette.noLine'), { lines: String(lineCount) })
                : t('palette.noLineNote')
              : t('palette.empty')}
        </p>
      ) : null}
      <div id="palette-keys" className="palette-keys">
        {actionHints.map((hint) => (
          <span
            key={hint.keys}
            className="palette-hint"
            data-active={hint.active ? 'true' : undefined}
          >
            <kbd>{shortcutLabel(hint.keys)}</kbd> {hint.label}
          </span>
        ))}
        {current?.kind === 'command' && (
          <button
            type="button"
            className="palette-hint palette-pin"
            aria-pressed={pinned}
            title={current.label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => togglePin(current)}
          >
            <kbd>{shortcutLabel('Alt+Enter')}</kbd>
            {t(pinned ? 'palette.unpin' : 'palette.pin')}
          </button>
        )}
        {quickPins && quickPins.length > 1 && pinned && (
          <span className="palette-hint">
            <kbd>
              {shortcutLabel('Alt+ArrowUp')} {shortcutLabel('Alt+ArrowDown')}
            </kbd>
            {t('palette.movePin')}
          </span>
        )}
        {temporary && <span role="status">{t('palette.pinUnavailable')}</span>}
        {showTabHint ? (
          <span className="palette-hint">
            <kbd>{shortcutLabel('Tab')}</kbd> {t('palette.openSource')}
          </span>
        ) : null}
        <span className="palette-hint">
          <kbd>{t('palette.key.escape')}</kbd>{' '}
          {escapeStep(state) === null ? t('palette.close') : t('palette.back')}
        </span>
      </div>
    </dialog>
  )
}
