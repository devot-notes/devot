import type { SearchResult } from '../../../../core/notes/types'
import {
  parseSearch,
  searchPlan,
  quoteSearchPhrase,
  type SearchScope,
} from '../../../../core/search'
import type { ScreensHandlers } from './ops'

/** What the native Search tab asks of the core. */
export interface SearchCore {
  readonly search: (
    query: string,
    scope?: SearchScope,
    options?: { flush?: boolean },
  ) => Promise<SearchResult>
}

/** Rewrite only unqualified spans so filters and parentheses survive verbatim. */
export function titlesOnly(query: string): string {
  return scopedText(query, 'title')
}

function scopedText(query: string, field: 'title' | 'task') {
  const { spans } = searchPlan(query)
  let scoped = query
  for (const { clause, start, end } of spans.reverse()) {
    if (clause.field === 'any') {
      scoped =
        scoped.slice(0, start) + field + ':' + quoteSearchPhrase(clause.value) + scoped.slice(end)
    }
  }
  return scoped
}

/** Rust has checked the query's length and its scope (`screens::message`). */
export function searchHandlers(core: () => Promise<SearchCore>): ScreensHandlers {
  return {
    search: async (args) => {
      const typed = String(args['query'])
      const tasks = args['scope'] === 'tasks'
      const query = tasks
        ? scopedText(typed, 'task')
        : args['scope'] === 'titles'
          ? titlesOnly(typed)
          : typed
      if (parseSearch(query).length === 0) return { rows: [], capped: false }
      const scope = tasks ? { bookId: null, filter: null, tasksOnly: true } : undefined
      const result = await (await core()).search(query, scope, { flush: true })
      return { rows: result.found, capped: result.capped }
    },
  }
}
