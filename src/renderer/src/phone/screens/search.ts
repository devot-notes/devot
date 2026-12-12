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
  const { spans } = searchPlan(query)
  let titled = query
  for (const { clause, start, end } of spans.reverse()) {
    if (clause.field === 'any') {
      titled =
        titled.slice(0, start) + 'title:' + quoteSearchPhrase(clause.value) + titled.slice(end)
    }
  }
  return titled
}

/** Rust has checked the query's length and its scope (`screens::message`). */
export function searchHandlers(core: () => Promise<SearchCore>): ScreensHandlers {
  return {
    search: async (args) => {
      const typed = String(args['query'])
      const query = args['scope'] === 'titles' ? titlesOnly(typed) : typed
      if (parseSearch(query).length === 0) return { rows: [], capped: false }
      const result = await (await core()).search(query, undefined, { flush: true })
      return { rows: result.found, capped: result.capped }
    },
  }
}
