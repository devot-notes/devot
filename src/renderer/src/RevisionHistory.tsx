import { useHistoryRefresh } from './historyChanges'
import {
  useEffect,
  useId,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import type { BookRecord, DiffBlock, HistoryEntry } from '../../core'
import { NOTE_STATUSES, type NoteStatus } from '../../core/storage'
import { errorCode } from '../../core/errors'
import { describeChange } from './historyChange'
import { historySearchText, searchWords } from './historyFilter'
import { HistoryFilter, HistorySteps } from './HistoryTools'
import { pickerStep } from './Picker'
import { isImeKey } from './ime'
import type { Core } from './core-client'
import { HistoryComparison } from './HistoryComparison'
import { fullDate } from './format'
import { displayTitle, displayTitles } from './headlines'
import { currentLocale, format, t } from './i18n'
import { failureText, logFailure } from './failure'
import { useModalDialog } from './modalDialog'

const PAGE = 80
const filters = [
  ['all', 'history.all'],
  ['body', 'history.body'],
  ['details', 'history.details'],
  ['ai', 'history.ai'],
  ['merge', 'history.merge'],
] as const

function matchesType(entry: HistoryEntry, kind: string) {
  if (kind === 'details') return entry.kind !== 'body'
  if (kind === 'body') return entry.kind === 'body'
  if (kind === 'ai' || kind === 'merge') return entry.kind === 'body' && entry[kind]
  return true
}

function describe(entry: HistoryEntry, books: ReadonlyMap<string, string>, locale: string): string {
  if (entry.kind === 'body' && entry.merge) {
    return format(t('history.beforeMerge'), {
      change: describe({ ...entry, merge: false }, books, locale),
    })
  }
  switch (entry.kind) {
    case 'body': {
      const change = describeChange(entry, locale)
      return entry.ai ? format(t('history.aiEdit'), { change }) : change
    }
    case 'title':
      return format(t('history.renamed'), { title: entry.value || t('note.untitled') })
    case 'book': {
      if (entry.value === null) return t('history.movedOut')
      const book = books.get(entry.value)
      return book ? format(t('history.moved'), { notebook: book }) : t('history.movedDeleted')
    }
    case 'status': {
      const status: NoteStatus = NOTE_STATUSES.find((s) => s === entry.value) ?? 'none'
      return format(t('history.status'), { status: t(`status.${status}`) })
    }
    case 'pinned':
      return t(entry.value === '1' ? 'history.pinned' : 'history.unpinned')
  }
}

type Load<T> = { kind: 'ready'; value: T } | { kind: 'failed'; message: string }
type Restore = { kind: 'idle' } | { kind: 'restoring' } | { kind: 'failed'; message: string }

/**
 * The Revision History sheet, or the inspector's History tab (`inline`): the note's versions and
 * metadata events, newest first. Picking a version shows how the note changed since; Restore makes
 * the note that version again (one undoable edit). A hidden tab (`shown` false) fetches nothing and
 * reads the versions again when it shows.
 */
export function RevisionHistory(props: {
  core: Core
  noteId: string
  title: string
  books: BookRecord[]
  onRestore: (update: Uint8Array) => void
  onClose?: () => void
  inline?: boolean
  mergeRevisionId?: string | undefined
  updatedAt?: number | undefined
  shown?: boolean
  readOnly?: boolean
}) {
  const { core, noteId } = props
  const shown = props.shown ?? true
  const prefix = useId()
  const entryId = (i: number) => `${prefix}-entry-${i}`
  const [revision, refresh] = useHistoryRefresh(shown ? noteId : undefined)
  const restoreRequest = useRef({ sequence: 0 })
  const listRequest = useRef({ sequence: 0 })
  const diffRequest = useRef({ sequence: 0 })
  const list = useRef<HTMLUListElement>(null)
  const read = useMemo(
    () => ({ core, noteId, revision, updatedAt: props.updatedAt, shown }),
    [core, noteId, revision, props.updatedAt, shown],
  )
  const [loaded, setLoaded] = useState<{ read: typeof read; result: Load<HistoryEntry[]> }>()
  const versions =
    loaded?.read.core === core && loaded.read.noteId === noteId ? loaded.result : undefined
  const all = versions?.kind === 'ready' ? versions.value : undefined
  const [text, setText] = useState('')
  const [kind, setKind] = useState('all')
  const [activeId, setActiveId] = useState<string>()
  const [diff, setDiff] = useState<{
    id: string
    read: typeof read
    result: Load<DiffBlock[]>
  }>()
  const [restoring, setRestoring] = useState<Restore>({ kind: 'idle' })
  const busy = restoring.kind === 'restoring'
  const locale = currentLocale()
  const books = useMemo(
    () => new Map(props.books.map((book) => [book.id, book.name])),
    [props.books],
  )
  const words = useMemo(() => searchWords(text), [text])
  const searching = words.length > 0
  const terms = useMemo(
    () =>
      searching
        ? all?.map((entry) =>
            historySearchText(
              entry.at,
              fullDate(entry.at, locale) + ' ' + describe(entry, books, locale),
            ),
          )
        : undefined,
    [searching, all, locale, books],
  )
  const entries = useMemo(
    () =>
      kind === 'all' && !terms
        ? all
        : all?.filter(
            (entry, i) =>
              matchesType(entry, kind) &&
              (!terms || words.every((word) => terms[i]!.includes(word))),
          ),
    [all, kind, terms, words],
  )
  const [label, setLabel] = useState<{ id: string; title: string | undefined }>()
  const named = label?.id === noteId ? label.title : undefined
  useEffect(() => {
    let current = true
    void displayTitles((ids) => core.headlines(ids), [{ id: noteId, title: props.title }]).then(
      (found) => current && setLabel({ id: noteId, title: found.get(noteId) }),
    )
    return () => {
      current = false
    }
  }, [core, noteId, props.title])

  const dialog = useModalDialog({
    onCancel: () => props.onClose?.(),
    busy,
    followClose: true,
    onOpen: () => list.current?.focus(),
  })
  useLayoutEffect(() => {
    const restoreGuard = restoreRequest.current
    return () => {
      restoreGuard.sequence++
    }
  }, [])

  useEffect(() => {
    if (!shown) return
    const listGuard = listRequest.current
    const request = ++listGuard.sequence
    const setVersions = (result: Load<HistoryEntry[]>) => setLoaded({ read, result })
    core.history(noteId).then(
      (found) => request === listGuard.sequence && setVersions({ kind: 'ready', value: found }),
      (e: unknown) =>
        request === listGuard.sequence &&
        setVersions({
          kind: 'failed',
          message: failureText('history.failed', logFailure(errorCode(e), 'W_HISTORY_FAILED')),
        }),
    )
    return () => {
      listGuard.sequence++
    }
  }, [core, noteId, read, shown])

  // The notice names a specific version. Never offer Restore on an unrelated fallback.
  const requested =
    activeId === undefined && kind === 'all' && !searching ? props.mergeRevisionId : undefined
  const found =
    entries?.findIndex((entry) =>
      requested === undefined
        ? entry.id === activeId
        : entry.id === requested && entry.kind === 'body' && entry.merge,
    ) ?? -1
  const unavailable = requested !== undefined && entries !== undefined && found < 0
  const active = Math.max(0, found)
  const page = Math.floor(active / PAGE)
  const start = page * PAGE
  const selected = unavailable ? undefined : entries?.[active]
  const versionId = selected?.kind === 'body' ? selected.id : undefined

  useEffect(() => {
    if (versionId === undefined || !shown) return
    const diffGuard = diffRequest.current
    const request = ++diffGuard.sequence
    const receive = (result: Load<DiffBlock[]>) => {
      if (request === diffGuard.sequence) setDiff({ id: versionId, read, result })
    }
    core.compareRevision(noteId, versionId).then(
      (blocks) => receive({ kind: 'ready', value: blocks }),
      (e: unknown) =>
        receive({
          kind: 'failed',
          message: failureText('history.failed', logFailure(errorCode(e), 'W_HISTORY_FAILED')),
        }),
    )
    return () => {
      diffGuard.sequence++
    }
  }, [core, noteId, versionId, read, shown])

  useEffect(() => {
    if (shown && selected)
      list.current?.children[active - start]?.scrollIntoView({ block: 'nearest' })
  }, [active, start, selected, shown])

  const pick = (i: number) => {
    if (busy) return
    setActiveId(entries?.[i]?.id)
    setRestoring({ kind: 'idle' })
  }

  const comparison = diff && diff.id === versionId && diff.read === read ? diff.result : undefined
  const blocks = comparison?.kind === 'ready' ? comparison.value : undefined
  const error =
    restoring.kind === 'failed'
      ? restoring.message
      : versions?.kind === 'failed'
        ? versions.message
        : comparison?.kind === 'failed'
          ? comparison.message
          : undefined
  const changed = blocks?.some((b) => b.kind === 'added' || b.kind === 'removed') ?? false

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!entries?.length || isImeKey(e.nativeEvent)) return
    const next =
      e.key === 'PageDown'
        ? Math.min(entries.length - 1, active + PAGE)
        : e.key === 'PageUp'
          ? Math.max(0, active - PAGE)
          : pickerStep(e.key, active, entries.length)
    if (next === undefined) return
    e.preventDefault()
    pick(next)
  }

  // A refreshed comparison may arrive before a refreshed list prunes a
  // compacted version. Never enable Restore using results from different reads.
  const canRestore = shown && !busy && !props.readOnly && changed && loaded?.read === read
  const restore = async () => {
    if (versionId === undefined || !canRestore) return
    const request = ++restoreRequest.current.sequence
    setRestoring({ kind: 'restoring' })
    try {
      const update = await core.restoreRevision(noteId, versionId)
      props.onRestore(update)
      if (restoreRequest.current.sequence !== request) return
      props.onClose?.()
      setRestoring({ kind: 'idle' })
      refresh((n) => n + 1)
    } catch (e) {
      if (restoreRequest.current.sequence !== request) return
      setRestoring({
        kind: 'failed',
        message: failureText('history.restoreFailed', logFailure(errorCode(e), 'W_HISTORY_FAILED')),
      })
    }
  }

  const content = (
    <>
      <h2 id={prefix} className="sheet-title">
        {t('history.title')}
      </h2>
      <p className="sheet-detail">
        {format(t('history.detail'), { title: named ?? displayTitle(props.title, undefined) })}
      </p>
      {error ? (
        <p role="alert" className="sheet-error">
          {error}{' '}
          {restoring.kind !== 'failed' && (
            <button type="button" className="button" onClick={() => refresh((n) => n + 1)}>
              {t('history.retry')}
            </button>
          )}
        </p>
      ) : null}
      {all && (all.length > 1 || text || kind !== 'all') ? (
        <HistoryFilter
          label={t('history.filter')}
          text={text}
          kind={kind}
          options={filters}
          onSearch={(value) => {
            setText(value)
            setRestoring({ kind: 'idle' })
          }}
          onPick={(value) => {
            setKind(value)
            setRestoring({ kind: 'idle' })
          }}
          busy={busy}
          onDown={() => list.current?.focus()}
        />
      ) : null}
      <div className="history-body">
        <div className="history-versions">
          <ul
            ref={list}
            className="history-list"
            role="listbox"
            tabIndex={0}
            aria-label={t('history.versions')}
            aria-activedescendant={selected ? entryId(active) : undefined}
            onKeyDown={onKeyDown}
          >
            {entries?.slice(start, start + PAGE).map((entry, index) => {
              const i = start + index
              return (
                <li
                  key={entry.id}
                  id={entryId(i)}
                  className="history-row"
                  role="option"
                  aria-selected={selected !== undefined && i === active}
                  aria-setsize={entries.length}
                  aria-posinset={i + 1}
                  data-kind={entry.kind === 'body' ? 'version' : 'event'}
                  onClick={() => pick(i)}
                >
                  <span className="history-when">{fullDate(entry.at, locale)}</span>
                  <span className="history-what">{describe(entry, books, locale)}</span>
                </li>
              )
            })}
          </ul>
          <HistorySteps
            index={page}
            total={Math.ceil((entries?.length ?? 0) / PAGE)}
            label="history.page"
            previous="history.newer"
            next="history.older"
            busy={busy}
            onStep={(index) => pick(index * PAGE)}
          />
        </div>
        {blocks && selected?.kind === 'body' ? (
          <HistoryComparison
            key={selected.id}
            blocks={blocks}
            readVersion={() => core.revisionText(noteId, selected.id)}
            busy={busy}
            empty={selected.length === 0}
          />
        ) : (
          <section className="history-diff" aria-label={t('history.changes')} tabIndex={0}>
            {unavailable ? (
              <p className="sheet-detail">{t('history.mergeUnavailable')}</p>
            ) : entries && entries.length === 0 ? (
              <p className="sheet-detail">
                {t(all?.length ? 'history.emptyFilter' : 'history.empty')}
              </p>
            ) : selected && selected.kind !== 'body' ? (
              <p className="sheet-detail">{t('history.eventDetail')}</p>
            ) : null}
          </section>
        )}
      </div>
      <div className="confirm-actions">
        {entries?.length === 0 ? null : (
          <button
            type="button"
            className="button"
            disabled={!canRestore}
            onClick={() => void restore()}
          >
            {t('history.restore')}
          </button>
        )}
        {!props.inline && (
          <button
            type="button"
            className="button button-default"
            disabled={busy}
            onClick={props.onClose}
          >
            {t('history.done')}
          </button>
        )}
      </div>
    </>
  )
  if (props.inline) return <div className="inspector-history">{content}</div>
  return (
    <dialog {...dialog} className="sheet history" aria-labelledby={prefix}>
      {content}
    </dialog>
  )
}
