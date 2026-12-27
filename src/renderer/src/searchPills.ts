import { TEMPLATES_BOOK_ID } from '../../core/books'
import { UUID_V7 } from '../../core/ids'
import {
  MAX_SEARCH_TERMS,
  searchNameRoundTrips,
  groupedDraft,
  completionSpans,
  replaceFilter,
  searchPlan,
  searchValue,
  statusFromName,
  type SearchField,
} from '../../core/search'
import {
  NOTE_STATUSES,
  type BookRecord,
  type NoteStatus,
  type TagColorValue,
  type TagRecord,
} from '../../core/storage'
import { sameName } from '../../core/tagNames'
import { t, type MessageKey } from './i18n'
import type { IconName } from './icons/symbols'

export type SearchPillField = 'book' | 'bookId' | 'tag' | 'tagId' | 'hashtag' | 'status' | 'pinned'

export interface SearchPill {
  id: string
  raw: string
  field: SearchPillField
  key: string
  value: string
  /** A human-readable label for an ID clause. The query retains the original ID. */
  label?: string
  negate: boolean
  tagColor?: TagColorValue | null
  start: number
  end: number
}

export interface SearchSuggestion {
  id: string
  clause: string
  label: string
  prefix: string
  detail?: string
  icon?: IconName
  tagColor?: TagColorValue | null
  status?: NoteStatus
}

export interface SearchSuggestionMatch {
  start: number
  end: number
  items: SearchSuggestion[]
}

export interface SearchFieldContext {
  books?: readonly BookRecord[] | undefined
  tags?: readonly TagRecord[] | undefined
}

// The sidebar and pills resolve the same completed names on every keystroke.
// Keep only positions in the current immutable list, never typed search text.
const tagMatches = new WeakMap<
  readonly Pick<TagRecord, 'name'>[],
  { index: number; unique?: boolean }[]
>()

export function matchingSearchTag<T extends Pick<TagRecord, 'name'>>(
  tags: readonly T[] | undefined,
  name: string,
  match: 'first' | 'unique',
): T | undefined {
  if (!tags?.length) return
  let recent = tagMatches.get(tags)
  if (!recent) {
    recent = []
    tagMatches.set(tags, recent)
  }
  let hit = recent.find((entry) => sameName(tags[entry.index]!.name, name))
  if (!hit) {
    const index = tags.findIndex((tag) => sameName(tag.name, name))
    if (index === -1) return
    hit = { index }
    if (recent.length === MAX_SEARCH_TERMS) recent.shift()
    recent.push(hit)
  }
  if (match === 'unique') {
    if (hit.unique === undefined) {
      hit.unique = true
      for (let i = hit.index + 1; i < tags.length; i++) {
        if (!sameName(tags[i]!.name, name)) continue
        hit.unique = false
        break
      }
    }
    if (!hit.unique) return
  }
  return tags[hit.index]
}

const SPACE = /\s/
const PILL_QUALIFIER = /^(in|book|bookId|tag|tagId|is|status|pinned):/i
const SUGGEST_QUALIFIER = /^(in|book|tag|is|status|pinned):(.*)$/i

const QUALIFIER_FIELD: Readonly<Record<string, SearchPillField>> = {
  in: 'book',
  book: 'book',
  bookid: 'bookId',
  tag: 'tag',
  tagid: 'tagId',
  is: 'status',
  status: 'status',
  pinned: 'pinned',
}

const STATUS_ICON: Readonly<Record<NoteStatus, IconName>> = {
  none: 'status.none',
  active: 'status.active',
  on_hold: 'status.onHold',
  completed: 'status.completed',
  dropped: 'status.dropped',
}

const visibleBook = (book: BookRecord) => book.id !== TEMPLATES_BOOK_ID && book.deletedAt === null

/** Look only in this field's list. During sync a parent can be missing or cyclic. */
function notebookLabels(books: readonly BookRecord[]) {
  let byId: Map<string, BookRecord> | undefined
  return (id: string) => {
    byId ??= new Map(books.filter(visibleBook).map((book) => [book.id, book]))
    const book = byId.get(id)
    if (!book) return undefined
    const seen = new Set([id])
    const path = [book.name]
    let parent = book.parentId
    while (parent && !seen.has(parent)) {
      seen.add(parent)
      const next = byId.get(parent)
      if (!next) break
      path.push(next.name)
      parent = next.parentId
    }
    const sibling = books.some(
      (other) =>
        visibleBook(other) &&
        other.id !== id &&
        other.parentId === book.parentId &&
        sameName(other.name, book.name),
    )
    return path.reverse().join(' / ') + (sibling ? ' · ' + id.slice(-6) : '')
  }
}

function pinnedBool(value: string): 'true' | 'false' | null {
  const key = value.trim().toLowerCase()
  if (key === 'true' || key === 'yes' || key === '1') return 'true'
  if (key === 'false' || key === 'no' || key === '0') return 'false'
  return null
}

function closeSingle(text: string, from: number): number {
  for (let i = text.indexOf("'", from + 1); i >= 0; i = text.indexOf("'", i + 1)) {
    if (i + 1 === text.length || SPACE.test(text[i + 1]!)) return i
  }
  return -1
}

function readClauseValue(
  text: string,
  at: number,
): { value: string; nextAt: number; closed: boolean } {
  const ch = text[at]
  if (ch === '"') {
    const close = text.indexOf('"', at + 1)
    if (close < 0) return { value: text.slice(at + 1), nextAt: text.length, closed: false }
    return { value: text.slice(at + 1, close), nextAt: close + 1, closed: true }
  }
  if (ch === "'") {
    const close = closeSingle(text, at)
    if (close < 0) return { value: text.slice(at + 1), nextAt: text.length, closed: false }
    return { value: text.slice(at + 1, close), nextAt: close + 1, closed: true }
  }
  let end = at
  while (end < text.length && !SPACE.test(text[end]!)) end += 1
  return { value: text.slice(at, end), nextAt: end, closed: true }
}

/**
 * Splits leading whitespace-terminated filter qualifiers into removable pills while keeping any
 * active draft (or single unspaced clause) inside the text input so `value` stays synced cleanly.
 */
export function splitSearchPills(
  value: string,
  context: SearchFieldContext = {},
): { pills: SearchPill[]; draft: string } {
  // A pill would imply a global filter and removing it can strand an OR.
  if (groupedDraft(value)) return { pills: [], draft: value }
  const pills: SearchPill[] = []
  const notebookLabel = notebookLabels(context.books ?? [])
  let at = 0
  let lastEnd = 0

  // Only terms the parser will consider can be active filters. Leave the
  // rest of a long paste in the draft for editing.
  while (at < value.length && pills.length < MAX_SEARCH_TERMS) {
    while (at < value.length && SPACE.test(value[at]!)) at += 1
    if (at >= value.length) break

    const start = at
    const negate = value[at] === '-'
    if (negate) at += 1
    if (at >= value.length) break

    let field: SearchPillField | undefined
    let key = ''
    if (value[at] === '#') {
      field = 'hashtag'
      key = '#'
      at += 1
    } else {
      const m = PILL_QUALIFIER.exec(value.slice(at, at + 12))
      const mapped = m?.[1] ? QUALIFIER_FIELD[m[1].toLowerCase()] : undefined
      if (!m || !mapped) break
      field = mapped
      key = m[1]!
      at += m[0].length
    }

    const parsed = readClauseValue(value, at)
    if (!parsed.closed || (value[at] === '"' && parsed.value.endsWith('\\'))) break
    at = parsed.nextAt
    // Completed clauses always end at whitespace so incomplete or unspaced tokens stay editable.
    if (at >= value.length || !SPACE.test(value[at]!)) break

    const clean = parsed.value.trim()
    if (!clean) break

    let tagColor: TagColorValue | null | undefined
    let label: string | undefined
    if (field === 'status' && statusFromName(clean) === null) break
    if (field === 'pinned' && pinnedBool(clean) === null) break
    if ((field === 'bookId' || field === 'tagId') && !UUID_V7.test(clean.toLowerCase())) break
    if (field === 'hashtag') {
      const matched = matchingSearchTag(context.tags, clean, 'first')
      if (!matched) break
      tagColor = matched.color
    } else if (field === 'tag') {
      tagColor = matchingSearchTag(context.tags, clean, 'first')?.color
    } else if (field === 'tagId') {
      const id = clean.toLowerCase()
      const tag = context.tags?.find(
        (item) => item.deletedAt === null && item.id.toLowerCase() === id,
      )
      label = tag?.name
      tagColor = tag?.color
    } else if (field === 'bookId') {
      label = notebookLabel(clean.toLowerCase())
    }

    pills.push({
      id: `${start}:${value.slice(start, at)}`,
      raw: value.slice(start, at),
      field,
      key,
      value: clean,
      ...(label ? { label } : {}),
      negate,
      ...(tagColor ? { tagColor } : {}),
      start,
      end: at,
    })
    lastEnd = at
  }

  if (pills.length === 0) return { pills: [], draft: value }
  // Consume the single delimiter space separating the completed pill prefix from the draft input.
  const draft = value[lastEnd] && SPACE.test(value[lastEnd]!) ? value.slice(lastEnd + 1) : ''
  return { pills, draft }
}

export function composeSearchValue(
  pills: readonly Pick<SearchPill, 'raw'>[],
  draft: string,
): string {
  if (pills.length === 0) return draft
  return `${pills.map((p) => p.raw).join(' ')} ${draft}`
}

export function removeSearchPill(value: string, target: Pick<SearchPill, 'start' | 'end'>): string {
  const before = value.slice(0, target.start).trimEnd()
  const after = value.slice(target.end).replace(/^\s+/, '')
  if (!before) return after
  return after ? `${before} ${after}` : `${before} `
}

/**
 * On Backspace at caret 0: unwraps an isolated last pill back into the input when the draft is
 * empty, or removes the last pill ahead of existing draft text.
 */
export function backspaceSearchPill(
  _value: string,
  pills: readonly SearchPill[],
  draft: string,
): string {
  const last = pills.at(-1)
  if (!last) return draft
  const rest = pills.slice(0, -1)
  if (draft === '')
    return rest.length === 0 ? last.raw : `${rest.map((p) => p.raw).join(' ')} ${last.raw}`
  return composeSearchValue(rest, draft)
}

function namedOrIdClause(
  prefix: string,
  idPrefix: string,
  field: SearchField,
  name: string,
  id: string,
  negate: boolean,
): { clause: string; prefix: string } {
  const neg = negate ? '-' : ''
  const fullPrefix = `${neg}${prefix}`
  const named = `${fullPrefix}${searchValue(name)}`
  return searchNameRoundTrips(named, field, name)
    ? { clause: named, prefix: fullPrefix }
    : { clause: `${neg}${idPrefix}${id}`, prefix: `${neg}${idPrefix}` }
}

function stripOpenQuote(raw: string): string {
  if (raw.startsWith('"') || raw.startsWith("'")) return raw.slice(1)
  return raw
}

const SUGGESTION_LIMIT = 20
const searchKey = (name: string) => name.normalize('NFC').toLowerCase()

function rankMatch<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string,
  extraOf?: (item: T) => string,
): T[] {
  const q = searchKey(query.trim())
  if (!q) return items.slice(0, SUGGESTION_LIMIT)
  // A complete name may follow thousands of prefixes. Keep a page per
  // rank so Return still accepts the name the user typed.
  const exact: T[] = []
  const prefix: T[] = []
  const substr: T[] = []
  for (const item of items) {
    const primary = searchKey(textOf(item))
    const secondary = extraOf ? searchKey(extraOf(item)) : ''
    if (primary === q || secondary === q) {
      exact.push(item)
      if (exact.length === SUGGESTION_LIMIT) return exact
    } else if (
      prefix.length < SUGGESTION_LIMIT &&
      (primary.startsWith(q) || secondary.startsWith(q))
    ) {
      prefix.push(item)
    } else if (
      prefix.length + substr.length < SUGGESTION_LIMIT &&
      (primary.includes(q) || secondary.includes(q))
    ) {
      substr.push(item)
    }
  }
  return [...exact, ...prefix, ...substr].slice(0, SUGGESTION_LIMIT)
}

/** Suggests filter completions for the token ending at `caret` in `draft`. */
export function searchSuggestions(
  draft: string,
  caret: number,
  context: SearchFieldContext = {},
  pillCount = 0,
): SearchSuggestionMatch {
  // Hoisting an unsearched term into a pill would evict an active clause.
  if (pillCount >= MAX_SEARCH_TERMS) return { start: caret, end: caret, items: [] }
  const span = completionSpans(draft).find(
    (s, i) =>
      i + pillCount < MAX_SEARCH_TERMS &&
      (s.end === caret || (s.start < caret && s.end > caret && SPACE.test(draft[caret]!))),
  )
  if (!span || span.clause.group !== undefined || span.clause.field.startsWith('task'))
    return { start: caret, end: caret, items: [] }
  const { negate } = span.clause
  const start = span.start - Number(negate)
  const end = span.end
  const body = draft.slice(span.start, caret)
  const neg = negate ? '-' : ''
  const hash = body.startsWith('#')
  const m = SUGGEST_QUALIFIER.exec(body)
  if (!hash && !m) return { start: caret, end: caret, items: [] }
  const qual = m?.[1] ?? '#'
  const key = qual.toLowerCase()
  const fragment = stripOpenQuote(m?.[2] ?? body.slice(1))

  if (key === 'in' || key === 'book') {
    const liveBooks = (context.books ?? []).filter(visibleBook)
    const books = rankMatch(liveBooks, fragment, (b) => b.name)
    const notebookLabel = notebookLabels(context.books ?? [])
    return {
      start,
      end,
      items: books.map((book) => {
        // Typed names still match all namesakes. A picked suggestion denotes
        // just that notebook, even if its twin fell outside the visible page.
        const ambiguous = liveBooks.some(
          (other) => other.id !== book.id && sameName(other.name, book.name),
        )
        const ref = ambiguous
          ? { clause: `${neg}bookId:${book.id}`, prefix: `${neg}${qual}:` }
          : namedOrIdClause(`${qual}:`, 'bookId:', 'book', book.name, book.id, negate)
        return {
          id: `book:${neg}${qual}:${book.id}`,
          ...ref,
          label: ambiguous ? (notebookLabel(book.id) ?? book.name) : book.name,
          icon: 'notebook',
        }
      }),
    }
  }

  if (hash || key === 'tag') {
    const tags = rankMatch(context.tags ?? [], fragment, (tag) => tag.name)
    return {
      start,
      end,
      items: tags.map((tag) => {
        const ref = namedOrIdClause(
          hash ? '#' : `${qual}:`,
          'tagId:',
          hash ? 'hashtag' : 'tag',
          tag.name,
          tag.id,
          negate,
        )
        return {
          id: hash ? `hashtag:${neg}${tag.id}` : `tag:${neg}${qual}:${tag.id}`,
          ...ref,
          label: tag.name,
          tagColor: tag.color,
        }
      }),
    }
  }

  if (key === 'is' || key === 'status') {
    const labelOf = (s: NoteStatus) => t(`status.${s}` as MessageKey)
    const statuses = rankMatch(NOTE_STATUSES, fragment, (s) => s, labelOf)
    return {
      start,
      end,
      items: statuses.map((status) => ({
        id: `status:${neg}${qual}:${status}`,
        clause: `${neg}${qual}:${status}`,
        prefix: `${neg}${qual}:`,
        label: status,
        detail: labelOf(status),
        icon: STATUS_ICON[status],
        status,
      })),
    }
  }

  const bools = rankMatch(['true', 'false'] as const, fragment, (v) => v)
  return {
    start,
    end,
    items: bools.map((val) => ({
      id: `pinned:${neg}${val}`,
      clause: `${neg}pinned:${val}`,
      prefix: `${neg}pinned:`,
      label: val,
      icon: 'notes.pinned',
    })),
  }
}

/** Accepts `suggestion`, keeping alternatives in place and hoisting simple filters. */
export function applySearchSuggestion(
  pills: readonly SearchPill[],
  draft: string,
  match: SearchSuggestionMatch,
  suggestion: SearchSuggestion,
): string {
  if (groupedDraft(draft, true)) {
    return composeSearchValue(
      pills,
      replaceFilter(
        draft,
        match.start,
        match.end,
        suggestion.clause,
        searchPlan(draft).branches.length > 1,
      ),
    )
  }
  const before = draft.slice(0, match.start).trimEnd()
  const after = draft.slice(match.end).trimStart()
  const remaining = [before, after].filter(Boolean).join(' ')
  return composeSearchValue([...pills, { raw: suggestion.clause }], remaining)
}
