import { TEMPLATES_BOOK_ID } from '../books'
import { errorCode } from '../errors'
import {
  excludeTemplates,
  searchPlan,
  mergeSearchHits,
  resolveSearch,
  SEARCH_LIMIT,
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
): Pick<NoteService, 'search' | 'searchByMeaning'> {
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
    return branches.flatMap(
      (branch) => resolveSearch(branch, { books, tags, scope, nameable }) ?? [],
    )
  }
  // Where the system has no sentence model, it never will in this run.
  let unavailable = false
  return {
    async search(query, scope, lookup) {
      const { branches } = searchPlan(query)
      if (!branches.length) return { found: [], capped: false }
      if (lookup?.flush !== false) await saveAll()
      const queries = await resolved(branches, scope)
      const pages: NoteSummary[][] = []
      for (const branch of queries) {
        const asked = lookup?.shortInTitles ? shortInTitles(branch) : branch
        pages.push(await queryNotes(storage, excludeTemplates(asked), SEARCH_LIMIT + 1))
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
