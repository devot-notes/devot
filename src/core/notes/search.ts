import { taskDay, taskMarker } from '../taskSchedule'
import { scheduledTasks } from '../taskSearch'
import { TEMPLATES_BOOK_ID } from '../books'
import { clipChars } from '../text'
import { errorCode } from '../errors'
import {
  excludeTemplates,
  searchPlan,
  mergeSearchHits,
  resolveSearchBranches,
  SEARCH_LIMIT,
  MAX_TERM_CHARS,
  shortInTitles,
  tidyExcerpt,
  type SearchClause,
  type SearchScope,
} from '../search'
import { queryNotes } from '../propertySearch'
import { semanticQuery } from '../semantic'
import type { NoteQuery, NoteSummary } from '../storage'
import type { NoteContext } from './context'
import type { Kernel } from './kernel'
import type { NoteService } from './types'

/** Related notes the list shows under a search's own results. */
const RELATED_LIMIT = 20

export function searchMethods(
  ctx: NoteContext,
  k: Kernel,
): Pick<NoteService, 'search' | 'searchByMeaning' | 'taskRows'> {
  const { storage } = ctx
  const { saveAll } = k.saving
  async function resolved(
    branches: SearchClause[][],
    scope: SearchScope | undefined,
  ): Promise<NoteQuery[]> {
    const clauses = branches.flat()
    const needs = (...fields: SearchClause['field'][]) =>
      clauses.some((c) => fields.includes(c.field))
    const [books, tags] = await Promise.all([
      scope?.bookId || needs('book', 'bookId') ? storage.listBooks() : [],
      needs('tag', 'tagId', 'hashtag') ? storage.listTags() : [],
    ])
    // `book:` and `bookId:` never name Templates.
    const nameable = books.filter((b) => b.id !== TEMPLATES_BOOK_ID)
    return resolveSearchBranches(branches, { books, tags, scope, nameable })
  }
  // Where the system has no sentence model, it never will in this run.
  let unavailable = false
  return {
    async taskRows(state, scope, term = '', filter, dismissedReminders) {
      // Background reminders read the saved index and never interrupt typing.
      if (filter !== 'reminders') await saveAll()
      const needle = clipChars(term.trim(), MAX_TERM_CHARS)
      // Apply the same predicate to the source notes and their indexed lines.
      // Filtering a page after clipping it would hide older matching tasks.
      const field = state === 'task' ? 'task' : state === 'todo' ? 'task-todo' : 'task-done'
      const today = taskDay()
      const marker = filter ? taskMarker(filter, today) : needle
      const [query] = await resolved(
        [
          [
            {
              field: marker ? field : 'has',
              value: marker || state,
              negate: false,
            },
          ],
        ],
        scope,
      )
      if (!query) return { rows: [], capped: false }
      if (filter)
        return scheduledTasks(
          storage,
          excludeTemplates(query),
          state,
          needle,
          filter,
          today,
          dismissedReminders,
        )
      // Each source has at least one matching task. One extra source suffices
      // to detect overflow even when every source has exactly one task.
      const sources = await storage.searchNotes(excludeTemplates(query), SEARCH_LIMIT + 1)
      if (!sources.length) return { rows: [], capped: false }
      const ids = sources.map((n) => n.id)
      const tasks = await storage.getTaskRows(ids, state, SEARCH_LIMIT + 1, needle)
      const before = new Map(sources.map((n) => [n.id, n]))
      const after = new Map((await storage.getSummaries(ids)).map((n) => [n.id, n]))
      const rows = tasks.flatMap((task) => {
        const was = before.get(task.noteId)
        const now = after.get(task.noteId)
        if (
          !was ||
          !now ||
          was.bodyVersion !== task.bodyVersion ||
          now.bodyVersion !== task.bodyVersion ||
          now.bookId !== was.bookId
        )
          return []
        return [{ ...task, title: now.title, bookId: now.bookId }]
      })
      return { rows: rows.slice(0, SEARCH_LIMIT), capped: rows.length > SEARCH_LIMIT }
    },
    async search(query, scope, lookup) {
      const { branches } = searchPlan(query)
      if (!branches.length) return { found: [], capped: false }
      if (lookup?.flush !== false) await saveAll()
      const queries = await resolved(branches, scope)
      const pages: NoteSummary[][] = []
      // Repeated pages contribute no new rows when ranks are interleaved.
      // Compare complete requests, including term order, groups and exclusions.
      const seen = queries.length > 1 ? new Set<string>() : undefined
      for (const branch of queries) {
        const asked = excludeTemplates(lookup?.shortInTitles ? shortInTitles(branch) : branch)
        if (seen) {
          const key = JSON.stringify(asked)
          if (seen.has(key)) continue
          seen.add(key)
        }
        pages.push(await queryNotes(storage, asked, SEARCH_LIMIT + 1))
      }
      const hits = mergeSearchHits(pages, SEARCH_LIMIT + 1)
      const found = hits.slice(0, SEARCH_LIMIT).map(({ excerpt, ...note }) => {
        const tidy = excerpt ? tidyExcerpt(excerpt) : ''
        return tidy ? { ...note, excerpt: tidy } : note
      })
      return { found, capped: hits.length > SEARCH_LIMIT }
    },
    async searchByMeaning(query, scope, limit = RELATED_LIMIT) {
      if (!storage.semanticSearch || unavailable) return []
      const { branches } = searchPlan(query)
      // A single embedding cannot represent alternatives with different exclusions.
      if (branches.length !== 1) return []
      // Filters alone supply no text to rank. Avoid another notebook/tag
      // round trip after exact search. An unknown hashtag may still be text.
      if (
        !branches[0]!.some(
          ({ field, negate }) =>
            !negate &&
            (field === 'any' || field === 'title' || field === 'body' || field === 'hashtag'),
        )
      )
        return []
      const [resolvedQuery] = await resolved(branches, scope)
      const asked = resolvedQuery && semanticQuery(excludeTemplates(resolvedQuery), limit)
      if (!asked) return []
      try {
        const hits = await storage.semanticSearch(asked)
        return hits.map(({ score: _score, passage: _passage, excerpt, ...note }) => {
          const tidy = excerpt ? tidyExcerpt(excerpt) : ''
          return tidy ? { ...note, excerpt: tidy } : note
        })
      } catch (error) {
        const code = errorCode(error)
        if (code === 'E_SEMANTIC_UNAVAILABLE') unavailable = true
        ctx.options.log?.('I_SEMANTIC_SEARCH_SKIPPED', code)
        return []
      }
    },
  }
}
