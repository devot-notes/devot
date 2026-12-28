import { useEffect, useMemo, useState } from 'react'
import type { NoteSummary } from '../../core/storage'
import type { Core } from './core-client'
import { titleMatches, previewLinks, runCleanup, type Edit, type Candidate } from './cleanupPlan'
import { dbChanged } from './externalChanges'
import { exactDate } from './format'
import { currentLocale, format, t } from './i18n'
import { useModalDialog } from './modalDialog'
import { Select } from './Select'
import './libraryCleanup.css'

const categories = ['isolated', 'broken', 'sameTitles', 'duplicates', 'allNotes'] as const
type Category = (typeof categories)[number]
type Row = Candidate & { key: string; group?: number }
type Result = Awaited<ReturnType<typeof runCleanup>> & { undo: boolean }
const pageSize = 40
const num = (n: number) => n.toLocaleString(currentLocale())
const title = (note: NoteSummary) => note.title || t('note.untitled')
const label = (note: NoteSummary) => title(note) + ' · ' + note.id.slice(-8)

async function inspect(core: Core, active: () => boolean, scope?: readonly string[]) {
  const allowed = scope && new Set(scope)
  const [all, tags, books] = await Promise.all([core.list(), core.listTags(), core.listBooks()])
  if (!active()) throw new Error('E_BATCH_INVALID')
  const notes = all.filter((note) => !allowed || (!!note.bookId && allowed.has(note.bookId)))
  const byId = new Map(notes.map((note) => [note.id, note]))
  const links = await core.cleanupLinks([...byId.keys()])
  const names = new Map(books.map((book) => [book.id, book.name]))
  const tagNames = new Map(tags.map((tag) => [tag.id, tag.name]))
  const describe = (note: NoteSummary) =>
    [
      (note.bookId && names.get(note.bookId)) || t('backups.unfiled'),
      ...note.tagIds.map((id) => tagNames.get(id)).filter(Boolean),
    ].join(' · ')
  return { notes, tags, byId, links, describe, titles: titleMatches(notes) }
}

type Snapshot = Awaited<ReturnType<typeof inspect>>
function candidates(data: Snapshot, category: Category, groups: string[][] | undefined): Row[] {
  const { notes, byId, links, titles } = data
  if (category === 'allNotes') return notes.map((note) => ({ note, key: note.id }))
  if (category === 'isolated') return links.isolated.map((id) => ({ note: byId.get(id)!, key: id }))
  if (category === 'broken')
    return links.missing.map(([id, target]) => ({ note: byId.get(id)!, key: id + target, target }))
  return (category === 'sameTitles' ? titles : (groups ?? [])).flatMap((group, i) =>
    group.map((id) => ({ note: byId.get(id)!, key: id, group: i + 1 })),
  )
}

interface Props {
  core: Core
  close: () => void
  scope?: readonly string[] | undefined
  openNote?: ((id: string) => void) | undefined
  readOnly?: boolean | undefined
}

export function LibraryCleanup({ core, close, scope, openNote, readOnly }: Props) {
  const [data, setData] = useState<Snapshot>()
  const [category, setCategory] = useState<Category>('isolated')
  const [offset, setOffset] = useState(0)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [tagId, setTag] = useState('')
  const [present, setPresent] = useState(true)
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState('')
  const [edits, setEdits] = useState<Edit[]>()
  const [result, setResult] = useState<Result>()
  const [duplicates, setDuplicates] = useState<string[][]>()
  const [phase, setPhase] = useState<
    'loading' | 'idle' | 'scanning' | 'reviewing' | 'writing' | 'failed'
  >('loading')
  const [request, setRequest] = useState({ scope })
  useEffect(() => {
    let active = true
    void inspect(core, () => active, request.scope).then(
      (value) => {
        if (active) {
          setData(value)
          setPhase('idle')
        }
      },
      () => {
        if (active) setPhase('failed')
      },
    )
    return () => {
      active = false
      void core.cancelCleanup()
    }
  }, [core, request])
  const busy = phase === 'writing' || phase === 'reviewing'
  const dialog = useModalDialog({ onCancel: close, busy, followClose: true })
  const rows = useMemo(() => {
    if (!data) return []
    const term = query.trim().toLowerCase()
    const list = candidates(data, category, duplicates)
    return term
      ? list.filter(({ note }) =>
          (title(note) + ' ' + data.describe(note)).toLowerCase().includes(term),
        )
      : list
  }, [data, category, duplicates, query])
  const page = rows.slice(offset, offset + pageSize)
  const chosen = page.filter((row) => selected.has(row.key))
  const broken = category === 'broken'
  const tag = data?.tags.find((item) => item.id === tagId)
  const destination = data?.byId.get(target)
  const reset = (at = 0) => {
    setOffset(at)
    setSelected(new Set())
  }
  const reload = () => {
    reset()
    setDuplicates(undefined)
    setData(undefined)
    setEdits(undefined)
    setResult(undefined)
    setPhase('loading')
    setRequest({ scope })
  }
  const scan = async () => {
    if (!data) return
    setPhase('scanning')
    try {
      setDuplicates(await core.cleanupDuplicates([...data.byId.keys()]))
      setPhase('idle')
    } catch {
      setPhase('failed')
    }
  }
  const preview = async () => {
    if (busy || readOnly) return
    if (broken && destination) {
      setPhase('reviewing')
      try {
        setEdits(await previewLinks(core, chosen, destination, scope))
        setPhase('idle')
      } catch {
        setPhase('failed')
      }
    } else if (!broken && tag) {
      setEdits(
        chosen
          .filter(({ note }) => note.tagIds.includes(tagId) !== present)
          .map(({ note }) => ({
            note,
            membership: {
              id: note.id,
              bookId: note.bookId,
              bodyVersion: note.bodyVersion,
              tagId,
              nameHlc: tag.nameHlc,
              present,
            },
          })),
      )
    }
  }
  const write = async () => {
    if (!edits || busy || readOnly || result?.undo) return
    setPhase('writing')
    const change = await runCleanup(core, result?.changed ?? edits, scope, !!result)
    setResult({ ...change, undo: !!result })
    setPhase('idle')
    if (change.changed.length)
      window.dispatchEvent(
        dbChanged(
          change.changed.map((edit) => edit.note.id),
          'graph',
        ),
      )
  }
  const rowTitle = (note: NoteSummary) =>
    openNote ? (
      <button
        type="button"
        className="cleanup-open"
        disabled={busy}
        onClick={() => openNote(note.id)}
      >
        {title(note)}
      </button>
    ) : (
      <strong>{title(note)}</strong>
    )
  const action = present ? t('backups.put') : t('backups.remove')
  const choices = useMemo(() => {
    const list: NoteSummary[] = []
    if (!broken || !data) return list
    const term = search.trim().toLowerCase()
    for (const note of data.notes) {
      if (!term || label(note).toLowerCase().includes(term)) list.push(note)
      if (list.length === 100) break
    }
    return list
  }, [data, search, broken])
  return (
    <dialog {...dialog} className="sheet cleanup" aria-labelledby="cleanup-title">
      <h2 className="sheet-title" id="cleanup-title">
        {t('backups.organize')}
      </h2>
      {phase === 'failed' ? (
        <p className="sheet-error" role="alert">
          {t('backups.checkFailed')}
        </p>
      ) : phase === 'loading' || phase === 'scanning' ? (
        <p className="sheet-detail" role="status">
          {t('backups.loading')}
        </p>
      ) : (
        data && (
          <>
            {edits ? (
              <section>
                {result ? (
                  <p role="status">
                    {format(t(result.undo ? 'backups.undone' : 'backups.result'), {
                      count: num(result.changed.length),
                      failed: num(result.failed.length),
                    })}
                  </p>
                ) : (
                  <>
                    <strong>{format(t('backups.review'), { count: num(edits.length) })}</strong>
                    {edits.length < chosen.length && (
                      <p>
                        {format(t('backups.skipped'), { count: num(chosen.length - edits.length) })}
                      </p>
                    )}
                  </>
                )}
                <div data-sheet-list="" className="cleanup-list">
                  {edits.map((edit) => (
                    <div key={edit.note.id} className="cleanup-row">
                      <div>
                        {label(edit.note)}
                        <small>
                          {'source' in edit
                            ? edit.source.before +
                              '[' +
                              edit.source.label +
                              ']' +
                              edit.source.after +
                              ' → ' +
                              label(edit.destination)
                            : action + ' · ' + tag?.name}
                        </small>
                      </div>
                      {result && (
                        <span>
                          {result.failed.includes(edit.note.id)
                            ? '×'
                            : result.changed.some((row) => row.note.id === edit.note.id)
                              ? '✓'
                              : '–'}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                {result && !result.undo && result.changed.length > 0 && (
                  <small>{t('backups.undoHint')}</small>
                )}
              </section>
            ) : (
              <>
                <div className="cleanup-tools">
                  <Select
                    aria-label={t('backups.category')}
                    value={category}
                    disabled={busy}
                    onChange={(e) => {
                      setCategory(e.target.value as Category)
                      setQuery('')
                      reset()
                    }}
                  >
                    {categories.map((key) => (
                      <option key={key} value={key}>
                        {t(`backups.${key}`)}
                      </option>
                    ))}
                  </Select>
                  <input
                    className="pick-filter"
                    type="search"
                    disabled={busy}
                    placeholder={t('backups.searchNotes')}
                    aria-label={t('backups.searchNotes')}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      reset()
                    }}
                  />
                </div>
                {data.links.partial && (broken || category === 'isolated') && (
                  <p>{t('backups.partial')}</p>
                )}
                {category === 'duplicates' && !duplicates ? (
                  <div className="cleanup-tools">
                    <p>{t('backups.scanHint')}</p>
                    <button type="button" className="button" onClick={() => void scan()}>
                      {t('backups.scan')}
                    </button>
                  </div>
                ) : !rows.length ? (
                  <p className="sheet-detail">{t('backups.none')}</p>
                ) : (
                  <>
                    <div className="cleanup-tools">
                      {!readOnly && (
                        <button
                          type="button"
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            setSelected(
                              new Set(
                                chosen.length === page.length ? [] : page.map((row) => row.key),
                              ),
                            )
                          }
                        >
                          {chosen.length === page.length
                            ? t('backups.clearPage')
                            : t('backups.selectPage')}
                        </button>
                      )}
                      <small>
                        {format(t('backups.position'), {
                          from: num(offset + 1),
                          to: num(offset + page.length),
                          count: num(rows.length),
                        })}
                      </small>
                      {rows.length > pageSize && (
                        <>
                          <button
                            type="button"
                            className="button"
                            disabled={busy || offset === 0}
                            onClick={() => reset(offset - pageSize)}
                          >
                            {t('backups.previous')}
                          </button>
                          <button
                            type="button"
                            className="button"
                            disabled={busy || offset + page.length >= rows.length}
                            onClick={() => reset(offset + pageSize)}
                          >
                            {t('backups.next')}
                          </button>
                        </>
                      )}
                    </div>
                    <div
                      key={category + offset + query}
                      data-sheet-list=""
                      className="cleanup-list"
                    >
                      {page.map(({ note, key, group, target: missing }) => (
                        <div className="cleanup-row" key={key}>
                          {!readOnly && (
                            <input
                              type="checkbox"
                              aria-label={label(note)}
                              disabled={busy}
                              checked={selected.has(key)}
                              onChange={(e) => {
                                const next = new Set(selected)
                                if (e.target.checked) next.add(key)
                                else next.delete(key)
                                setSelected(next)
                              }}
                            />
                          )}
                          <div>
                            {rowTitle(note)}
                            <small>
                              {data.describe(note)} · {exactDate(note.updatedAt, currentLocale())} ·{' '}
                              {note.id.slice(-8)}
                            </small>
                          </div>
                          {group && (
                            <small>{format(t('backups.group'), { count: num(group) })}</small>
                          )}
                          {missing && <small title={missing}>→ {missing.slice(-8)}</small>}
                        </div>
                      ))}
                    </div>
                    {!readOnly &&
                      (broken ? (
                        <>
                          <small>{t('backups.linkHint')}</small>
                          <div className="cleanup-tools">
                            <input
                              type="search"
                              disabled={busy}
                              className="pick-filter"
                              value={search}
                              placeholder={t('backups.destination')}
                              aria-label={t('backups.destination')}
                              onChange={(e) => {
                                setSearch(e.target.value)
                                setTarget('')
                              }}
                            />
                            <Select
                              value={target}
                              aria-label={t('backups.target')}
                              disabled={busy}
                              onChange={(e) => setTarget(e.target.value)}
                            >
                              <option value="">{t('backups.target')}</option>
                              {choices?.map((note) => (
                                <option key={note.id} value={note.id}>
                                  {label(note)}
                                </option>
                              ))}
                            </Select>
                          </div>
                        </>
                      ) : (
                        <div className="cleanup-tools">
                          <Select
                            value={String(present)}
                            aria-label={t('backups.tagAction')}
                            onChange={(e) => setPresent(e.target.value === 'true')}
                          >
                            <option value="true">{t('backups.put')}</option>
                            <option value="false">{t('backups.remove')}</option>
                          </Select>
                          <Select
                            data-tag=""
                            value={tagId}
                            aria-label={t('backups.selectTag')}
                            onChange={(e) => setTag(e.target.value)}
                          >
                            <option value="">{t('backups.selectTag')}</option>
                            {data.tags.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                      ))}
                  </>
                )}
              </>
            )}
          </>
        )
      )}
      <div className="confirm-actions">
        {busy && (
          <span role="status">
            {phase === 'writing' ? t('backups.writing') : t('backups.loading')}
          </span>
        )}
        {(result || phase === 'failed') && (
          <button type="button" disabled={busy} className="button" onClick={reload}>
            {t('backups.rescan')}
          </button>
        )}
        {result && !result.undo && result.changed.length > 0 && !readOnly && (
          <button type="button" className="button" disabled={busy} onClick={() => void write()}>
            {t('notice.undo')}
          </button>
        )}
        {edits && !result ? (
          <>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => setEdits(undefined)}
            >
              {t('dialog.cancel')}
            </button>
            <button
              type="button"
              className="button button-default"
              disabled={busy || readOnly || !edits.length}
              onClick={() => void write()}
            >
              {t('backups.apply')}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button" disabled={busy} onClick={close}>
              {t('backups.done')}
            </button>
            {!readOnly && !result && phase !== 'failed' && page.length > 0 && (
              <button
                type="button"
                className="button button-default"
                disabled={busy || !chosen.length || !(broken ? destination : tag)}
                onClick={() => void preview()}
              >
                {t('backups.preview')}
              </button>
            )}
          </>
        )}
      </div>
    </dialog>
  )
}
