import { useMemo, useState } from 'react'
import type { BookNode } from '../../core/books'
import { bookQuery, tagClause } from '../../core/search'
import { NOTE_STATUSES, type TagRecord } from '../../core/storage'
import { sameName } from '../../core/tagNames'
import { format, t, type MessageKey } from './i18n'
import { isImeKey } from './ime'
import { Select } from './Select'
import { appendCondition, textCondition, type Relation, type TextField } from './savedSearchRules'

const FIELDS = [
  'status',
  'tag',
  'book',
  'pinned',
  'has',
  'title',
  'body',
  'task',
  'property',
] as const
type Field = (typeof FIELDS)[number]
const FIELD_LABELS: Record<Field, MessageKey> = {
  status: 'table.status',
  book: 'search.rule.book',
  tag: 'search.rule.tag',
  pinned: 'search.rule.pin',
  has: 'search.rule.checklist',
  title: 'search.rule.title',
  body: 'search.rule.body',
  task: 'search.rule.task',
  property: 'search.rule.property',
}
const freeText = (field: Field): field is TextField =>
  field === 'title' || field === 'body' || field === 'task' || field === 'property'

function listBooks(roots: readonly BookNode[]) {
  const out: { id: string; name: string; path: string }[] = []
  const visit = (nodes: readonly BookNode[], parent: string) => {
    for (const node of nodes) {
      const path = parent ? format(t('search.rule.path'), { parent, name: node.name }) : node.name
      out.push({ id: node.id, name: node.name, path })
      visit(node.children, path)
    }
  }
  visit(roots, '')
  return out
}

function choices(field: Field, tags: readonly TagRecord[], books: ReturnType<typeof listBooks>) {
  if (field === 'status')
    return NOTE_STATUSES.map((status) => ({ id: status, label: t(`status.${status}`) }))
  if (field === 'tag') return tags.map((tag) => ({ id: tag.id, label: tag.name }))
  if (field === 'book') return books.map((book) => ({ id: book.id, label: book.path }))
  if (field === 'pinned')
    return [
      { id: 'true', label: t('search.rule.pinned') },
      { id: 'false', label: t('search.rule.notPinned') },
    ]
  return [
    { id: 'todo', label: t('search.rule.open') },
    { id: 'done', label: t('search.rule.done') },
    { id: 'task', label: t('search.rule.any') },
  ]
}

function token(
  field: Field,
  input: string,
  tags: readonly TagRecord[],
  books: ReturnType<typeof listBooks>,
) {
  if (!input) return
  if (freeText(field)) return textCondition(field, input)
  if (field === 'tag') {
    const tag = tags.find((entry) => entry.id === input)
    return tag && tagClause(tag)
  }
  if (field === 'book') {
    const book = books.find((b) => b.id === input)
    if (!book) return
    // Notebook names can repeat under different parents.
    return books.some((other) => other.id !== book.id && sameName(other.name, book.name))
      ? 'bookId:' + book.id
      : bookQuery(book)
  }
  return field + ':' + input
}

export function SavedSearchCondition({
  query,
  tags,
  bookTree,
  onAdd,
}: {
  query: string
  tags: readonly TagRecord[]
  bookTree: readonly BookNode[]
  onAdd: (query: string) => void
}) {
  const [field, setField] = useState<Field>('status')
  const [relation, setRelation] = useState<Relation>('and')
  const [value, setValue] = useState('active')
  const books = useMemo(() => (field === 'book' ? listBooks(bookTree) : []), [field, bookTree])
  const options = freeText(field) ? [] : choices(field, tags, books)
  const selected =
    freeText(field) || options.some((item) => item.id === value) ? value : (options[0]?.id ?? '')
  const clause = token(field, selected, tags, books)
  const next = clause ? appendCondition(query, clause, relation) : undefined
  const add = () => {
    if (!next) return
    onAdd(next)
    if (freeText(field)) setValue('')
  }
  return (
    <>
      <div className="saved-condition" role="group" aria-label={t('search.rule.add')}>
        <Select
          aria-label={t('search.rule.relation')}
          value={relation}
          onChange={(event) => setRelation(event.target.value as Relation)}
        >
          <option value="and">{t('search.rule.and')}</option>
          <option value="or">{t('search.rule.or')}</option>
          <option value="exclude">{t('search.rule.exclude')}</option>
        </Select>
        <Select
          aria-label={t('search.rule.field')}
          value={field}
          onChange={(event) => {
            const kind = event.target.value as Field
            setField(kind)
            setValue(kind === 'status' ? 'active' : '')
          }}
        >
          {FIELDS.map((kind) => (
            <option
              key={kind}
              value={kind}
              disabled={(kind === 'book' && !bookTree.length) || (kind === 'tag' && !tags.length)}
            >
              {t(FIELD_LABELS[kind])}
            </option>
          ))}
        </Select>
        {freeText(field) ? (
          <input
            className="pick-filter"
            value={value}
            dir="auto"
            type="text"
            aria-label={t('search.rule.value')}
            autoComplete="off"
            spellCheck={false}
            placeholder={t(field === 'property' ? 'search.rule.key' : 'search.rule.value')}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || isImeKey(event.nativeEvent)) return
              event.preventDefault()
              add()
            }}
          />
        ) : (
          <Select
            value={selected}
            aria-label={t('search.rule.value')}
            onChange={(event) => setValue(event.target.value)}
          >
            {options.map((item) => (
              <option key={item.id} value={item.id} dir="auto">
                {item.label}
              </option>
            ))}
          </Select>
        )}
        <button
          type="button"
          className="button"
          disabled={!next}
          aria-label={t('search.rule.add')}
          onClick={add}
        >
          {t('search.rule.apply')}
        </button>
      </div>
      {selected.trim() && !next ? (
        <p className="sheet-detail saved-condition-hint">{t('search.rule.invalid')}</p>
      ) : null}
    </>
  )
}
