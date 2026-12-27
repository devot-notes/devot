// Adjacent clauses must all hold. Uppercase OR separates alternatives, with parentheses
// for grouping: work (apple OR pear). Quote literal operators.
//
//   word  "a phrase"       the title or body contains it (case-insensitive substring)
//   title:word  body:word  only the title, or only the body, contains it
//   line:(x y)             x and y occur on one line of Markdown
//   block:(x y)            within one Markdown block
//   section:(x y)          between consecutive headings, including the opening heading
//   has:task  has:todo  has:done   any checkbox, unchecked or checked
//   task:word              an unchecked or checked Markdown task line contains it
//   task-todo:  task-done: only unchecked or only checked task lines
//   book:Name  in:Name     the note is in that notebook or one of its sub-notebooks
//   tag:Name               the note has that tag
//   #Name                  the note has that tag, or if no tag has that name, contains the text #Name
//   status:Name  is:Name   the note has that status (an ID such as on_hold, or a name such as "On Hold")
//   property:key or property:key=value   front matter presence, scalar or list membership
//   link:ID or link:devot://note/ID   sources linking to this ID, even if unresolved
//   bookId:ID  tagId:ID    like book: and tag:, by ID (a malformed ID is searched as text)
//   pinned:true|false      the note is pinned (or not); yes, no, 1 and 0 also work
//   -anything              excludes what the clause matches
//
// Names match in any case; values with spaces are quoted (book:"Weekly notes"
// or book:'Weekly notes').
// Anything the parser cannot read (an unknown qualifier, an empty value, a
// status that does not exist) is searched for as plain text, so a query
// never fails. Storage uses its trigram index for text of three characters
// or more and scans for shorter text (common two-character Chinese words).

import {
  bookWithDescendants,
  booksWithDescendants,
  MAX_BOOK_NAME_CHARS,
  TEMPLATES_BOOK_ID,
} from './books'
import { expandGroups, type SearchToken } from './searchGroups'
import { frontMatterEnd } from './frontMatterHead'
import { UUID_V7 } from './ids'
import { readableText } from './readable'
import {
  NOTE_STATUSES,
  type BookRecord,
  type NoteQuery,
  type NoteStatus,
  type SetCondition,
  type PropertyCondition,
  type TagRecord,
  type TextCondition,
} from './storage'
import { wellFormed } from './text'
import { MAX_TAG_NAME_CHARS, sameName } from './tagNames'
import type { NoteFilter } from './tags'
import { escapeRegExp } from './escapeRegExp'

export const MAX_SEARCH_TERMS = 10
/** Notebook and tag names resolve to IDs before storage, so they keep up to the longest name a notebook or tag can have. */
export const MAX_TERM_CHARS = 100
export const SEARCH_LIMIT = 200

export type SearchField =
  | Exclude<TextCondition['field'], 'task-state'>
  | 'has'
  | 'book'
  | 'tag'
  | 'hashtag'
  | 'status'
  | 'bookId'
  | 'tagId'
  | 'link'
  | 'property'
  | 'pinned'

export interface SearchClause {
  field: SearchField
  group?: number
  value: string
  negate: boolean
}

export interface SearchScope {
  tasksOnly?: boolean
  bookId: string | null
  filter: NoteFilter | null
}

const RANGE_FIELDS = ['line', 'block', 'section'] as const
export function isRangeField(field: string): field is (typeof RANGE_FIELDS)[number] {
  return RANGE_FIELDS.some((name) => name === field)
}

const TASK_FIELDS = ['task', 'task-todo', 'task-done'] as const
const NAMED_FIELDS = [
  'title',
  'body',
  ...TASK_FIELDS,
  ...RANGE_FIELDS,
  'book',
  'tag',
  'status',
  'pinned',
  'bookId',
  'tagId',
  'link',
  'property',
  'has',
] as const
const QUALIFIERS = new Map<string, SearchField>([
  ...NAMED_FIELDS.map((field) => [field.toLowerCase(), field] as const),
  ['in', 'book'],
  ['is', 'status'],
])
const QUALIFIER = /^([A-Za-z-]+):/
const SPACE = /\s/
const MAX_SEARCH_TOKENS = 4 * MAX_SEARCH_TERMS

export function statusFromName(name: string): NoteStatus | null {
  const key = name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '_')
  if (key === 'no_status') return 'none'
  return (NOTE_STATUSES as readonly string[]).includes(key) ? (key as NoteStatus) : null
}

/** True, false, yes, no, 1, 0 in any case; null for any other value. */
function pinnedFromValue(value: string): 'true' | 'false' | null {
  const key = value.trim().toLowerCase()
  if (key === 'true' || key === 'yes' || key === '1') return 'true'
  if (key === 'false' || key === 'no' || key === '0') return 'false'
  return null
}

const MAX_CHARS: Partial<Record<SearchField, number>> = {
  book: MAX_BOOK_NAME_CHARS,
  tag: MAX_TAG_NAME_CHARS,
  hashtag: MAX_TAG_NAME_CHARS,
}

const clip = (value: string, field: SearchField = 'any') => {
  const limit = MAX_CHARS[field] ?? MAX_TERM_CHARS
  return (value.length <= limit ? value : value.slice(0, codePointsAhead(value, 0, limit))).trim()
}

/** A clause with where it sits in the (well-formed) query: from after its minus sign to its end. */
export interface SearchSpan {
  clause: SearchClause
  start: number
  end: number
}

/** Never throws: what cannot be read is searched as text. */
export const parseSearch = (query: string): SearchClause[] => scanSearch(query).map((s) => s.clause)

/** Keep operator boundaries for completion even before the closing parenthesis is typed. */
export function groupedDraft(query: string, completing = false) {
  if (!query.includes('OR') && !query.includes(':(')) return null
  const tokens: SearchToken[] = []
  let scoped = false
  const spans = tokenize(query, tokens, completing, () => {
    scoped = true
  })
  return tokens.includes('OR') || scoped ? { tokens, spans } : null
}

/** Spans stay in source order for highlights, tag renames and Titles scope. */
export function searchPlan(query: string): { spans: SearchSpan[]; branches: SearchClause[][] } {
  const group = groupedDraft(query)
  if (group && group.tokens.length <= MAX_SEARCH_TOKENS && group.spans.length <= MAX_SEARCH_TERMS) {
    const branches = expandGroups(group.tokens)
    if (branches) return { spans: group.spans, branches }
  }
  // Incomplete expressions keep the original literal search behaviour while typing.
  const spans = tokenize(query)
  return { spans, branches: spans.length ? [spans.map((span) => span.clause)] : [] }
}

function scanSearch(query: string): SearchSpan[] {
  return searchPlan(query).spans
}

/** Completion accepts unfinished quoted filter names and incomplete groups. */
export function completionSpans(query: string) {
  // Preserve every operator recognized by the running search. A pending quote
  // must not extend a replacement over an existing alternative or scoped group.
  return tokenize(query, groupedDraft(query, true) ? [] : undefined, true)
}

function tokenize(
  query: string,
  tokens?: SearchToken[],
  completing = false,
  onScoped?: () => void,
): SearchSpan[] {
  const text = wellFormed(query)
  const clauses: SearchSpan[] = []
  let at = 0
  // A task-scoped group assigns its field to each alternative. Do not
  // rewrite the source: phone Titles and the editor rely on its positions.
  const scopes: { field: SearchField; group?: number }[] = []

  /** The closing single quote is the next one at the end of the text or before a space, so an apostrophe inside ('don't stop') does not close it. */
  const closeSingle = (from: number) => {
    for (let i = text.indexOf("'", from + 1); i >= 0; i = text.indexOf("'", i + 1)) {
      if (i + 1 === text.length || SPACE.test(text[i + 1]!) || (tokens && text[i + 1] === ')'))
        return i
    }
    return -1
  }
  /** A single quote opens a phrase only when a closing one follows, so don't and 'tis stay words. */
  const opensPhrase = (filter = false) =>
    text[at] === '"' || (text[at] === "'" && ((filter && completing) || closeSingle(at) >= 0))
  const closeDouble = () => {
    let close = text.indexOf('"', at + 1)
    // An odd run of backslashes escapes the quote.
    while (close >= 0 && text[close - 1] === '\\') {
      let start = close - 1
      while (text[start - 1] === '\\') start -= 1
      if ((close - start) % 2 === 0) break
      close = text.indexOf('"', close + 1)
    }
    return close
  }
  // Stored notebook and tag names predate text escapes. A backslash in a
  // name has always been literal, including right before the closing quote.
  const quoted = (literalName = false) => {
    const single = text[at] === "'"
    const close = single ? closeSingle(at) : literalName ? text.indexOf('"', at + 1) : closeDouble()
    const boundary =
      close < 0 && tokens && completing
        ? text
            .slice(at + 1)
            .search(/\)|\s+(?:OR(?=[\s)]|$)|(?:task(?:-todo|-done)?|line|block|section):\()/i)
        : -1
    const end = close >= 0 ? close : boundary >= 0 ? at + 1 + boundary : text.length
    const raw = text.slice(at + 1, end)
    const value =
      single || literalName || !raw.includes('\\') ? raw : raw.replace(/\\(["\\])/g, '$1')
    at = close < 0 ? end : close + 1
    return value
  }
  const wordEnd = tokens ? /[\s)]/ : SPACE
  const word = () => {
    const start = at
    while (at < text.length && !wordEnd.test(text[at]!)) at += 1
    return text.slice(start, at)
  }

  while (at < text.length && clauses.length < MAX_SEARCH_TERMS + (tokens ? 1 : 0)) {
    if (tokens && tokens.length > MAX_SEARCH_TOKENS) break
    const char = text[at]
    if (tokens && (char === '(' || char === ')')) {
      if (char === '(') scopes.push(scopes.at(-1) ?? { field: 'any' })
      else scopes.pop()
      tokens.push(char)
      at += 1
      continue
    }
    if (SPACE.test(text[at]!)) {
      at += 1
      continue
    }
    // A leading minus excludes, unless nothing follows it.
    const negate = text[at] === '-' && at + 1 < text.length && !wordEnd.test(text[at + 1]!)
    if (negate) at += 1
    const bodyStart = at

    const scope = scopes.at(-1)
    let field: SearchField = scope?.field ?? 'any'
    let value: string
    let qualified = false
    if (opensPhrase()) {
      value = quoted()
    } else if (field !== 'any') {
      value = word()
    } else if (text[at] === '#' && at + 1 < text.length && !wordEnd.test(text[at + 1]!)) {
      qualified = true
      field = 'hashtag'
      at += 1
      value = opensPhrase(true) ? quoted(true) : word()
    } else {
      const key = QUALIFIER.exec(text.slice(at, at + 12))
      const name = key?.[1] ? QUALIFIERS.get(key[1].toLowerCase()) : undefined
      if (key && name) {
        qualified = true
        field = name
        at += key[0].length
        if (
          tokens &&
          !negate &&
          (field.startsWith('task') || isRangeField(field)) &&
          text[at] === '('
        ) {
          onScoped?.()
          scopes.push(isRangeField(field) ? { field, group: at } : { field })
          tokens.push('(')
          at += 1
          continue
        }
        value = opensPhrase(true) ? quoted(field === 'tag' || field === 'book') : word()
      } else {
        value = word()
      }
    }

    if (tokens && !negate && text.slice(bodyStart, at) === 'OR') {
      tokens.push('OR')
      continue
    }
    let clean = clip(value, field)
    if (field === 'status') {
      const status = statusFromName(clean)
      clean = status ?? ''
    } else if (field === 'bookId' || field === 'tagId' || field === 'link') {
      clean = clean.toLowerCase()
      if (field === 'link' && clean.startsWith('devot://note/'))
        clean = clean.slice('devot://note/'.length)
      if (!UUID_V7.test(clean)) clean = ''
    } else if (field === 'has') {
      const state = clean.toLowerCase()
      clean = ['task', 'todo', 'done'].includes(state) ? state : ''
    } else if (field === 'property') {
      if (clean.startsWith('=')) clean = ''
    } else if (field === 'pinned') {
      clean = pinnedFromValue(clean) ?? ''
    }
    if (qualified && clean === '') {
      // Malformed: search for what was typed, as text.
      field = 'any'
      clean = clip(text.slice(bodyStart, at))
    }
    // An empty phrase ("") is no clause.
    if (clean === '') continue
    const clause: SearchClause = { field, value: clean, negate }
    if (scope?.group !== undefined) clause.group = scope.group
    tokens?.push(clause)
    clauses.push({
      clause,
      start: bodyStart,
      end: at,
    })
  }
  return clauses
}

export function quoteSearchPhrase(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/** A value as a query would spell it, so that it parses back whole after a qualifier or `#`. */
export function searchValue(value: string, grouped = true): string {
  if (
    (!(grouped || value.includes('OR')) || !value.includes(')')) &&
    !SPACE.test(value) &&
    value[0] !== '"' &&
    value[0] !== "'"
  )
    return value
  // Single quotes also preserve backslashes for clients that decode double-quoted escapes.
  return value.includes('"') || (value.includes('\\') && !/'[\s)]/.test(value))
    ? `'${value}'`
    : `"${value}"`
}

export const searchNameRoundTrips = (
  query: string,
  field: SearchField,
  name: string,
  grouped = true,
) => {
  const [clause, ...rest] = parseSearch(query)
  if (rest.length || clause?.field !== field || clause.value !== name) return false
  // A generated name must also survive insertion immediately before a closing group.
  return !grouped || !query.includes(')') || tokenize(query, [])[0]?.end === query.length
}

/** A query for this tag: by name, or by ID when no quoting holds the name (`Clients' "urgent"`). */
export function tagQuery(tag: { id: string; name: string }): string {
  const named = `#${searchValue(tag.name)}`
  return searchNameRoundTrips(named, 'hashtag', tag.name) ? named : `tagId:${tag.id}`
}

/** A clause for this tag that keeps meaning it when it is gone: `tag:Name`, or by ID when no quoting holds the name. */
export function tagClause(tag: { id: string; name: string }, grouped = true): string {
  const named = `tag:${searchValue(tag.name, grouped)}`
  return searchNameRoundTrips(named, 'tag', tag.name, grouped) ? named : `tagId:${tag.id}`
}

/** A query for this notebook: by name, or by ID when no quoting holds the name. */
export function bookQuery(book: { id: string; name: string }): string {
  const named = `in:${searchValue(book.name)}`
  return searchNameRoundTrips(named, 'book', book.name) ? named : `bookId:${book.id}`
}

type SettledClause = SearchClause & { field: Exclude<SearchField, 'hashtag'> }

/**
 * The query with each `#Name` that names a tag spelled `tag:Name`, so that it keeps meaning the
 * tag after the tag is gone (it then matches nothing, where `#Name` would turn into text).
 * `#Name` that names no tag, and everything else, stays as written.
 */
export function pinTagNames(
  query: string,
  tags: readonly Pick<TagRecord, 'id' | 'name'>[],
): string {
  return rewriteTags(query, (clause, grouped) => {
    if (clause.field !== 'hashtag') return
    const tag = tags.find((t) => sameName(t.name, clause.value))
    return tag && tagClause(tag, grouped)
  })
}

function rewriteTags(
  query: string,
  spell: (clause: SearchClause, grouped: boolean) => string | undefined,
) {
  const { branches, spans } = searchPlan(query)
  const group = groupedDraft(query)
  const grouped =
    branches.length > 1 ||
    (group !== null &&
      group.tokens.length <= MAX_SEARCH_TOKENS &&
      group.spans.length <= MAX_SEARCH_TERMS &&
      expandGroups(group.tokens) !== null)
  // An unfinished group still needs literal parentheses protected when spelling names.
  const protect = grouped || query.includes('OR') || query.includes(':(')
  let text = wellFormed(query)
  for (const { clause, start, end } of spans.reverse()) {
    if (clause.field !== 'tag' && clause.field !== 'hashtag') continue
    const spelled = spell(clause, protect)
    if (!spelled) continue
    text = replaceFilter(text, start, end, spelled, grouped)
  }
  return text
}

/** A quoted clause can be followed immediately by another, e.g. #"a"title:x. */
export function replaceFilter(
  text: string,
  start: number,
  end: number,
  spelled: string,
  grouped: boolean,
) {
  const next = text[end]
  // A double-quoted name already ends unambiguously, even in literal mode.
  const apart =
    next !== undefined &&
    (!grouped || next !== ')') &&
    !SPACE.test(next) &&
    !/^-?(?:[a-z]+:|#)"/i.test(spelled)
      ? ' '
      : ''
  return text.slice(0, start) + spelled + apart + text.slice(end)
}

/**
 * The query with each clause naming `tag` (`tag:Name`, `-tag:Name` or `#Name`, quoted or not) naming
 * it `name` instead, as `tag:name`, or by ID when no quoting holds the name or with `byId`.
 * Everything else stays as written.
 */
export function renameTagInQuery(
  query: string,
  tag: Pick<TagRecord, 'id' | 'name'>,
  name: string,
  byId = false,
): string {
  return rewriteTags(query, (clause, grouped) => {
    if (!sameName(clause.value, tag.name)) return
    return byId ? `tagId:${tag.id}` : tagClause({ id: tag.id, name }, grouped)
  })
}

/** `#x` is known only here, where the tags are: the parser cannot tell a tag from `#include`. */
function settleHashtag(
  clause: SearchClause,
  tags: readonly Pick<TagRecord, 'id' | 'name'>[],
): SettledClause {
  if (clause.field !== 'hashtag') return clause as SettledClause
  return tags.some((t) => sameName(t.name, clause.value))
    ? { ...clause, field: 'tag' }
    : { ...clause, field: 'any', value: clip(`#${clause.value}`) }
}

export function highlightTerms(
  clauses: readonly SearchClause[],
  tags: readonly TagRecord[] = [],
): {
  title: string[]
  body: string[]
} {
  const positive = clauses.map((c) => settleHashtag(c, tags)).filter((c) => !c.negate)
  const of = (fields: SearchField[]) =>
    positive.filter((c) => fields.includes(c.field)).map((c) => c.value)
  return { title: of(['any', 'title']), body: of(['any', 'body', ...TASK_FIELDS, ...RANGE_FIELDS]) }
}

/** Longest terms first; null for none. */
export function searchPattern(terms: readonly string[]): RegExp | null {
  const pattern = [...new Set(terms.filter((t) => t !== ''))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|')
  return pattern ? new RegExp(pattern, 'giu') : null
}

export function matchSegments(
  text: string,
  pattern: RegExp | null,
): { text: string; match: boolean }[] {
  if (!text) return []
  if (!pattern) return [{ text, match: false }]
  const segments: { text: string; match: boolean }[] = []
  let last = 0
  // matchAll works on a copy of the pattern, so it can be shared.
  for (const m of wellFormed(text).matchAll(pattern)) {
    if (m[0] === '') continue
    if (m.index > last) segments.push({ text: text.slice(last, m.index), match: false })
    const previous = segments.at(-1)
    if (previous?.match && m.index === last) previous.text += m[0]
    else segments.push({ text: m[0], match: true })
    last = m.index + m[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last), match: false })
  return segments
}

export const EXCERPT_CHARS = 160
export const EXCERPT_BEFORE = 40

/** Code points of a long body read on each side of a found word (see bodyExcerpt); a body of at most twice as many is read whole. */
const EXCERPT_STRETCH = 300
const EXCERPT_PLACES = 8

/** Lower case, one character for one, as the trigram index and the Rust store's `fold` do (tests/support/folds.json holds shared cases). */
const fold = (chars: readonly string[]) =>
  chars.map((c) => {
    const lower = c.toLowerCase()
    return [...lower].length === 1 ? lower : c
  })

/** Folded as `fold` does, with the same UTF-16 layout: only U+0130 lowers to two code points, and U+03A3 lowers by context, so without them the whole string's lower case is the same. Storage scans terms too short for its trigram index with this, as the SQL function `devot_fold` (tests/support/sqlite-adapter.ts, storage/search.rs). */
export const foldText = (text: string) =>
  /[\u0130\u03a3]/.test(text) ? fold([...text]).join('') : text.toLowerCase()

/**
 * How storage may scan for a term too short for the trigram index and find what `devot_fold` would, more cheaply (#48):
 * - `none`: no character folds to any of the text's but itself, so it is read as written;
 * - `ascii`: ASCII letters too (only an ASCII capital and the Kelvin sign fold to them), read through SQLite's lower() with the Kelvin sign replaced by `k`;
 * - `fold`: anything else, read through `devot_fold`.
 * The Rust store's `scan_folding` is the same; tests check every code point.
 */
export function scanFolding(text: string): 'none' | 'ascii' | 'fold' {
  if (CASELESS.test(text)) return 'none'
  return ASCII_OR_CASELESS.test(text) ? 'ascii' : 'fold'
}
const CASELESS_WIDE = String.raw`\u{3000}-\u{9fff}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{20000}-\u{3ffff}`
const CASELESS = new RegExp(String.raw`^[\0-\x40\x5b-\x60\x7b-\x7f${CASELESS_WIDE}]*$`, 'u')
const ASCII_OR_CASELESS = new RegExp(String.raw`^[\0-\x7f${CASELESS_WIDE}]*$`, 'u')

/** UTF-16 index `count` code points before `at` (0 at the most). */
function codePointsBack(text: string, at: number, count: number): number {
  let i = at
  for (let n = 0; n < count && i > 0; n += 1) {
    i -= 1
    if (i > 0 && isLowSurrogate(text.charCodeAt(i)) && isHighSurrogate(text.charCodeAt(i - 1))) {
      i -= 1
    }
  }
  return i
}

/** UTF-16 index `count` code points after `at` (the end at the most). */
function codePointsAhead(text: string, at: number, count: number): number {
  let i = at
  for (let n = 0; n < count && i < text.length; n += 1) {
    i += isHighSurrogate(text.charCodeAt(i)) && isLowSurrogate(text.charCodeAt(i + 1)) ? 2 : 1
  }
  return i
}

const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff
const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff

const longerThan = (text: string, count: number) =>
  text.length > 2 * count || (text.length > count && codePointsAhead(text, 0, count) < text.length)

function codePointsBetween(text: string, from: number, to: number, limit: number): number {
  let count = 0
  for (let i = from; i < to && count < limit; count += 1) i = codePointsAhead(text, i, 1)
  return count
}

/** Where the excerpt starts (UTF-16): EXCERPT_BEFORE code points before the first term, or at the start. */
function placeIn(text: string, terms: readonly string[]) {
  const folded = foldText(text)
  for (const term of terms) {
    const wanted = foldText(term)
    if (!wanted) continue
    const at = folded.indexOf(wanted)
    if (at < 0) continue
    const from = codePointsBack(text, at, EXCERPT_BEFORE)
    return {
      text,
      from,
      at,
      before: codePointsBetween(text, from, at, EXCERPT_BEFORE),
    }
  }
  return undefined
}

const isBreak = (char: string | undefined) =>
  char === ' ' || char === '\n' || char === '\t' || char === '\r'

/** An excerpt never opens with the tail of a word. A cut with no break before the term (a term in a long word, or text without spaces) stays where it falls. The Rust store's `word_start` follows the same rule. */
function wordStart(text: string, from: number, at: number): number {
  if (from === 0 || isBreak(text[from - 1]) || isBreak(text[from])) return from
  let i = from
  while (i < at && !isBreak(text[i])) i += 1
  if (i >= at) return from
  while (i < at && isBreak(text[i])) i += 1
  return i
}

const excerptAt = (
  { text, from, at }: { text: string; from: number; at: number },
  cut: boolean,
) => {
  const start = wordStart(text, from, at)
  return `${cut || start > 0 ? '\u2026' : ''}${text.slice(start, codePointsAhead(text, start, EXCERPT_CHARS))}`
}

/**
 * About 160 characters of readable text around the first of `terms`, with an ellipsis when it starts mid-text; undefined when no term is found.
 *
 * A body longer than twice EXCERPT_STRETCH is not read whole, so a page of results costs the same however long the notes are: terms are looked for as written, at
 * most EXCERPT_PLACES times, and each place is read with EXCERPT_STRETCH characters on each side as a body of its own. What lies outside the stretch (an open code
 * fence, a link reference defined elsewhere) is not known there. The Rust store's `body_excerpt` follows the same rule (tests/support/excerpts.json).
 */
export function bodyExcerpt(
  body: string,
  terms: readonly string[],
  truncated = false,
): string | undefined {
  if (!truncated && !longerThan(body, 2 * EXCERPT_STRETCH)) {
    const place = placeIn(readableText(body), terms)
    return place && excerptAt(place, false)
  }
  const text = frontMatterEnd(body)
  if (truncated && (text >= body.length || (text === 0 && body.startsWith('---')))) return undefined
  const readable = (start: number, stop: number) =>
    readableText(start === 0 ? body.slice(0, stop) : `\n${body.slice(start, stop)}`)
  // Search in chunks so a match near the start of a multi-MiB body does not fold the whole string.
  const CHUNK = 16_384
  let fullLower: string | undefined
  const findNext = (wanted: string, from: number): number => {
    if (fullLower !== undefined) return fullLower.indexOf(wanted, from)
    if (body.length - from <= CHUNK * 2) {
      if (from === 0) {
        fullLower = foldText(body)
        return fullLower.indexOf(wanted, from)
      }
      const rel = foldText(body.slice(from)).indexOf(wanted)
      return rel < 0 ? -1 : from + rel
    }
    const overlap = wanted.length - 1
    for (let pos = from; pos < body.length;) {
      let end = Math.min(body.length, pos + CHUNK)
      if (end < body.length && isHighSurrogate(body.charCodeAt(end - 1))) end += 1
      const rel = foldText(body.slice(pos, end)).indexOf(wanted)
      if (rel >= 0) return pos + rel
      if (end >= body.length) return -1
      let next = end - overlap
      if (next <= pos) next = end
      if (
        next > 0 &&
        isLowSurrogate(body.charCodeAt(next)) &&
        isHighSurrogate(body.charCodeAt(next - 1))
      ) {
        next -= 1
      }
      pos = next
    }
    return -1
  }
  for (const term of terms) {
    const wanted = foldText(term)
    if (!wanted) continue
    let from = text
    for (let tries = 0; tries < EXCERPT_PLACES; tries += 1) {
      const at = findNext(wanted, from)
      if (at < 0) break
      // EXCERPT_STRETCH characters on each side, from the body's start when
      // that reaches the front matter.
      let start = codePointsBack(body, at, EXCERPT_STRETCH)
      if (start <= text) start = 0
      let stop = codePointsAhead(body, at + wanted.length, EXCERPT_STRETCH)
      if (truncated && stop >= body.length) return undefined
      let place = placeIn(readable(start, stop), [term])
      // Shown near an end of the stretch (another place than this one): read
      // further that way, a stretch at a time, until the excerpt fits.
      for (let more = 0; place && more < EXCERPT_PLACES; more += 1) {
        const short = start > 0 && place.before < EXCERPT_BEFORE
        const long =
          stop < body.length &&
          codePointsBetween(place.text, place.from, place.text.length, EXCERPT_CHARS) <
            EXCERPT_CHARS
        if (!short && !long) break
        if (short) start = codePointsBack(body, start, EXCERPT_STRETCH)
        if (start <= text) start = 0
        if (long) {
          stop = codePointsAhead(body, stop, EXCERPT_STRETCH)
          if (truncated && stop >= body.length) return undefined
        }
        place = placeIn(readable(start, stop), [term])
      }
      if (place) return excerptAt(place, start > 0)
      from = codePointsAhead(body, at, 1)
    }
    // On a truncated prefix, a miss for the first term might still match later in the full body.
    if (truncated) return undefined
  }
  return undefined
}

export const excerptTerms = (query: NoteQuery) =>
  query.text
    .filter((t) => !t.negate && t.field !== 'title' && t.field !== 'task-state')
    .map((t) => t.value)

export interface ResolveContext {
  books: readonly Pick<BookRecord, 'id' | 'name' | 'parentId'>[]
  tags: readonly Pick<TagRecord, 'id' | 'name'>[]
  scope?: SearchScope | undefined
  nameable?: readonly Pick<BookRecord, 'id' | 'name' | 'parentId'>[] | undefined
}

interface BranchLookups {
  scopeBooks?: string[]
  names: Map<SearchClause, { clause: SettledClause; ids?: string[] }>
}

/** Group expansion shares the original clause objects. Look up each common
 * name once, only within this search and its current notebook visibility. */
export function resolveSearchBranches(
  branches: readonly SearchClause[][],
  context: ResolveContext,
): NoteQuery[] {
  const shared: BranchLookups | undefined = branches.length > 1 ? { names: new Map() } : undefined
  return branches.flatMap((branch) => resolveBranch(branch, context, shared) ?? [])
}

/** Null when nothing can match: a name or ID that names nothing, or contradictory pinned clauses. */
export function resolveSearch(
  clauses: readonly SearchClause[],
  context: ResolveContext,
): NoteQuery | null {
  return resolveBranch(clauses, context)
}

function resolveBranch(
  clauses: readonly SearchClause[],
  context: ResolveContext,
  shared?: BranchLookups,
): NoteQuery | null {
  const { books, tags, scope } = context
  const nameable = context.nameable ?? books
  const text: TextCondition[] = []
  const sets: SetCondition[] = []
  const properties: PropertyCondition[] = []
  let pinned: boolean | null = null

  if (scope?.bookId) {
    const ids = shared?.scopeBooks?.slice() ?? [...bookWithDescendants(books, scope.bookId)]
    if (shared) shared.scopeBooks ??= ids
    sets.push({ kind: 'book', ids, negate: false })
  }
  const filter = scope?.filter
  if (filter?.kind === 'status') sets.push({ kind: 'status', ids: [filter.status], negate: false })
  if (filter?.kind === 'tag') sets.push({ kind: 'tag', ids: [filter.tagId], negate: false })
  if (filter?.kind === 'pinned') pinned = true

  for (const clause of clauses) {
    const lookup = shared?.names.get(clause)
    const c = lookup?.clause ?? settleHashtag(clause, tags)
    if (
      c.field === 'any' ||
      c.field === 'title' ||
      c.field === 'body' ||
      c.field === 'task' ||
      c.field === 'task-todo' ||
      c.field === 'task-done' ||
      isRangeField(c.field)
    ) {
      if (shared && !lookup && clause.field === 'hashtag') shared.names.set(clause, { clause: c })
      text.push({ ...c, field: c.field })
      continue
    }
    if (c.field === 'has') {
      // A single character avoids sending a state name to the trigram ranker.
      const value = c.value === 'todo' ? '0' : c.value === 'done' ? '1' : '*'
      text.push({ field: 'task-state', value, negate: c.negate })
      continue
    }
    if (c.field === 'property') {
      const split = c.value.indexOf('=')
      properties.push(
        split < 0
          ? { key: c.value, negate: c.negate }
          : {
              key: c.value.slice(0, split),
              value: c.value.slice(split + 1),
              negate: c.negate,
            },
      )
      continue
    }
    if (c.field === 'pinned') {
      // `-pinned:true` is `pinned:false`. Two clauses that disagree (or one
      // that disagrees with the view's Pinned filter) match nothing.
      const want = (c.value === 'true') !== c.negate
      if (pinned !== null && pinned !== want) return null
      pinned = want
      continue
    }
    let ids: string[]
    if (lookup?.ids) ids = [...lookup.ids]
    else if (c.field === 'status' || c.field === 'link') ids = [c.value]
    else if (c.field === 'tag') ids = tags.filter((t) => sameName(t.name, c.value)).map((t) => t.id)
    else if (c.field === 'tagId') ids = tags.some((t) => t.id === c.value) ? [c.value] : []
    else if (c.field === 'bookId') {
      // Only a notebook the context may name (so AI cannot reach a hidden
      // one by its ID), with its sub-notebooks, as `book:` does.
      ids = nameable.some((b) => b.id === c.value) ? [...bookWithDescendants(books, c.value)] : []
    } else {
      const named = nameable.filter((b) => sameName(b.name, c.value)).map((b) => b.id)
      ids = [...booksWithDescendants(books, named)]
    }
    if (shared && !lookup) shared.names.set(clause, { clause: c, ids })
    const kind = c.field === 'bookId' ? 'book' : c.field === 'tagId' ? 'tag' : c.field
    if (ids.length > 0) sets.push({ kind, ids, negate: c.negate })
    else if (!c.negate) return null
  }
  // A metadata-only alternative still needs a task. Adding this after parsing
  // keeps the user's final clause intact at the search term limit.
  if (scope?.tasksOnly && !text.some((t) => !t.negate && t.field.startsWith('task'))) {
    text.push({ field: 'task-state', value: '*', negate: false })
  }
  return { text, sets, pinned, ...(properties.length ? { properties } : {}) }
}

// These conditions cannot be evaluated from the list's summaries alone.
export function needsSearchIndex(query: NoteQuery) {
  return (
    Boolean(query.properties?.length) ||
    query.text.length > 0 ||
    query.sets.some((set) => set.kind === 'link')
  )
}

/** Search never finds Templates. A query a notebook narrows already excludes them; any other gets one more condition, so the longest query stays within the conditions storage accepts. */
export function excludeTemplates(query: NoteQuery): NoteQuery {
  const books = query.sets.filter((s) => s.kind === 'book')
  if (books.some((s) => !s.negate)) {
    // A Devot from before templates could nest Templates in a notebook; its
    // notes still stay out. A narrowing notebook is never Templates itself.
    const drop = (ids: string[]) => ids.filter((id) => id !== TEMPLATES_BOOK_ID)
    return {
      ...query,
      sets: query.sets.map((s) =>
        s.kind === 'book' && !s.negate && s.ids.includes(TEMPLATES_BOOK_ID)
          ? { ...s, ids: drop(s.ids) }
          : s,
      ),
    }
  }
  const excluded = books.find((s) => s.negate)
  const sets = excluded
    ? query.sets.map((s) => (s === excluded ? { ...s, ids: [...s.ids, TEMPLATES_BOOK_ID] } : s))
    : [...query.sets, { kind: 'book' as const, ids: [TEMPLATES_BOOK_ID], negate: true }]
  return { ...query, sets }
}

export const indexable = (value: string) => [...value].length >= 3

/** Text the index cannot take and no field names is looked for in titles alone: a scan of titles reads the list's index, never a body. */
export function shortInTitles(query: NoteQuery): NoteQuery {
  return {
    ...query,
    text: query.text.map((t) =>
      t.field === 'any' && !indexable(t.value) ? { ...t, field: 'title' as const } : t,
    ),
  }
}

const ftsColumn = (field: TextCondition['field']) =>
  field === 'any' ? '' : field === 'title' ? 'title : ' : 'body_md : '

export function ftsQuery(conditions: readonly Pick<TextCondition, 'field' | 'value'>[]): string {
  return conditions
    .map((c) => `${ftsColumn(c.field)}"${c.value.replaceAll('"', '""')}"`)
    .join(' AND ')
}

export function tidyExcerpt(raw: string): string {
  const ellipsis = '…'
  const cut = raw.startsWith(ellipsis)
  const body = (cut ? raw.slice(1) : raw).replace(/\s+/g, ' ').trim()
  return body && cut ? `${ellipsis}${body}` : body
}

/** Scores from separate queries are not comparable. Interleave ranks, breaking ties in query order. */
export function mergeSearchHits<T extends { id: string }>(pages: T[][], limit: number): T[] {
  if (pages.length === 1 && pages[0]!.length <= limit) return pages[0]!
  const seen = new Map<string, T>()
  const depth = Math.max(0, ...pages.map((page) => page.length))
  for (let i = 0; i < depth && seen.size < limit; i += 1) {
    for (const page of pages) {
      const row = page[i]
      if (row && !seen.has(row.id)) seen.set(row.id, row)
      if (seen.size >= limit) break
    }
  }
  return [...seen.values()]
}
