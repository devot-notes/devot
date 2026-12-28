import { useEffect, useMemo, useState } from 'react'
import { fileUri } from '../../../core/files'
import { MAX_BODY_IDS, type NoteSummary } from '../../../core/storage'
import { invoke } from '../ipc'
import { t } from '../i18n'
import { Select } from '../Select'
import { duplicates, type FileRow } from './model'

const bytes = new Intl.NumberFormat(undefined, {
  style: 'unit',
  unit: 'megabyte',
  maximumFractionDigits: 2,
})
type FilesProps = { notes: readonly NoteSummary[]; open: (id: string) => void }
export function Files(props: FilesProps) {
  const [attempt, retry] = useState(0)
  return <Inventory key={attempt} {...props} retry={() => retry((n) => n + 1)} />
}
function Inventory({
  retry,
  notes,
  open,
}: {
  retry: () => void
  notes: readonly NoteSummary[]
  open: (id: string) => void
}) {
  const [rows, setRows] = useState<FileRow[]>()
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [matches, setMatches] = useState<string[]>()

  const titles = useMemo(() => new Map(notes.map((n) => [n.id, n.title])), [notes])
  const files = useMemo(() => rows?.filter((row) => titles.has(row.noteId)), [rows, titles])
  useEffect(() => {
    let stale = false
    async function inventory() {
      const ids = [...titles.keys()]
      const result: FileRow[] = []
      for (let i = 0; i < ids.length; i += MAX_BODY_IDS) {
        if (stale) break
        const batch = await invoke<FileRow[]>('attachment_inventory', {
          ids: ids.slice(i, i + MAX_BODY_IDS),
        })
        for (const row of batch) result.push(row)
      }
      return result.sort((a, b) => b.size - a.size)
    }
    void inventory().then(
      (result) => {
        if (!stale) setRows(result)
      },
      () => {
        if (!stale) setFailed(true)
      },
    )
    return () => {
      stale = true
    }
  }, [titles])
  useEffect(() => {
    if (!files || kind !== 'duplicates') return
    let stale = false
    void duplicates(
      files,
      (id) => invoke<string>('attachment_digest', { id }),
      () => stale,
    ).then(
      (result) => {
        if (!stale) setMatches(result)
      },
      () => {
        if (!stale) setFailed(true)
      },
    )
    return () => {
      stale = true
    }
  }, [files, kind])
  const list = useMemo(() => {
    if (kind !== 'duplicates') return files
    const map = new Map(files?.map((f) => [f.id, f]))
    return matches?.flatMap((id) => map.get(id) ?? [])
  }, [files, kind, matches])
  const term = query.trim().toLowerCase()
  const filtered = list?.filter(
    (row) =>
      (kind === 'all' || kind === 'duplicates' || row.mime.startsWith(kind)) &&
      (!term || [row.name, titles.get(row.noteId)].some((s) => s?.toLowerCase().includes(term))),
  )
  const [limit, setLimit] = useState(40)
  return (
    <>
      <div className="desk-row">
        <input
          type="search"
          className="find-field"
          aria-label={t('desk.search')}
          placeholder={t('desk.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setLimit(40)
          }}
        />
        <Select
          aria-label={t('desk.kind')}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value)
            setMatches(undefined)
            setLimit(40)
            setFailed(false)
            if (!rows) retry()
          }}
        >
          <option value="all">{t('desk.all')}</option>
          <option value="image/">{t('desk.images')}</option>
          <option value="application/pdf">{t('desk.pdf')}</option>
          <option value="duplicates">{t('desk.duplicates')}</option>
        </Select>
      </div>
      {failed ? (
        <button
          className="button"
          onClick={() => {
            setFailed(false)
            retry()
          }}
        >
          {t('graph.retry')}
        </button>
      ) : !filtered ? (
        <p role="status">{t('desk.checking')}</p>
      ) : (
        <>
          <p className="desk-caption" role="status">
            {filtered.length} ·{' '}
            {bytes.format(filtered.reduce((total, f) => total + f.size, 0) / 1000000)} ·{' '}
            {t(kind === 'duplicates' ? 'desk.same' : 'desk.bySize')}
          </p>
          {filtered.slice(0, limit).map((f) => (
            <button
              type="button"
              key={f.id}
              className="pick-row task-source"
              onClick={() => open(f.noteId)}
            >
              {f.mime.startsWith('image/') ? (
                <img loading="lazy" alt="" src={fileUri(f.id)} />
              ) : (
                <span>{t('desk.pdf')}</span>
              )}
              <span className="pick-name" dir="auto">
                {f.name}
              </span>
              <span className="pick-name desk-caption" dir="auto">
                {titles.get(f.noteId) || t('note.untitled')}
              </span>
              <span>{bytes.format(f.size / 1000000)}</span>
            </button>
          ))}
          {filtered.length > limit && (
            <button className="button" onClick={() => setLimit((n) => n + 40)}>
              {t('desk.more')}
            </button>
          )}
        </>
      )}
    </>
  )
}
