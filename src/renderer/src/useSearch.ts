import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { NoteSummary } from '../../core'
import { indexable, parseSearch, type SearchScope } from '../../core/search'
import { countBucket } from '../../core/usage'
import type { Core } from './core-client'
import { keepUnchanged } from './listUpdates'
import { coalesced } from './mainWindows'
import { latestOnly } from './preview/latest'
import { track } from './usage'
import { useStable } from './stable'
import { bridgeEvent } from './windowEvents'

export interface Search {
  query: string
  scope: SearchScope | undefined
}

export interface SearchResults {
  found: NoteSummary[]
  capped: boolean
  search: Search
}

/** Notes related to a search by meaning (semantic search), for the search they answer. */
export interface RelatedResults {
  notes: NoteSummary[]
  search: Search
}

const SEARCH_SETTLED_MS = 1000
const INDEXED_SEARCH_DELAY_MS = 40
const DEFAULT_SEARCH_DELAY_MS = 120

function searchDelay(query: string): number {
  // A hashtag may resolve to text; a positive indexed term is needed for ranked search.
  let delay = DEFAULT_SEARCH_DELAY_MS
  for (const { field, value, negate } of parseSearch(query)) {
    if (field === 'hashtag') return DEFAULT_SEARCH_DELAY_MS
    if (field !== 'any' && field !== 'title' && field !== 'body') continue
    if (!indexable(value)) return DEFAULT_SEARCH_DELAY_MS
    if (!negate) delay = INDEXED_SEARCH_DELAY_MS
  }
  return delay
}

export function useSearch(core: Core | undefined) {
  const [ranSearch, setRanSearch] = useState<string>()
  const [query, setQuery] = useState('')
  const [searchIn, setSearchIn] = useState<'all' | 'view'>('view')
  const [results, setResults] = useState<SearchResults>()
  const [related, setRelated] = useState<RelatedResults>()
  const searchField = useRef<HTMLInputElement>(null)
  const runSearch = useRef<(search: Search) => void>(undefined)
  const latestSearch = useRef<Search>({ query: '', scope: undefined })
  const pending = useRef<(cancel?: true) => boolean>(undefined)
  const [searchRequest, setSearchRequest] = useState(0)
  const askSearchField = useCallback(() => setSearchRequest((n) => n + 1), [])
  const rerunSearch = useCallback(() => {
    const search = latestSearch.current
    if (pending.current || !search.query.trim() || !runSearch.current) return
    // A library refresh invalidates both in-flight answers even if the
    // filter text stayed the same. Only the new snapshot can start ranking.
    latestSearch.current = { ...search }
    runSearch.current(latestSearch.current)
  }, [])
  // A running worker can still be showing the previous query's rows. Consume
  // Return until this answer commits, even if the debounce has already fired.
  const afterSearch = useRef<(() => void) | undefined>(undefined)
  const failedSearch = useRef<Search>(undefined)
  const submitSearch = useStable((onResults?: () => void) => {
    const search = latestSearch.current
    if (!search.query.trim() || results?.search === search) return false
    afterSearch.current = onResults
    if (failedSearch.current === search) rerunSearch()
    else pending.current?.()
    return true
  })
  useEffect(() => {
    if (results?.search !== latestSearch.current) return
    const done = afterSearch.current
    afterSearch.current = undefined
    if (results.found.length) done?.()
  }, [results])
  // The worker proxy is callable. Pass a thunk so React never invokes it.
  const [owner, setOwner] = useState(() => core)
  if (core !== owner || (!query.trim() && (results || related))) {
    setOwner(() => core)
    setResults(undefined)
    setRelated(undefined)
  }
  useEffect(() => {
    if (!core) return
    let alive = true
    const current = (search: Search) => alive && latestSearch.current === search
    const arm = () => {
      if (!alive) return
      // Asked once a search's own results are in, so they never wait for it.
      const runRelated = latestOnly(
        async (search: Search) => {
          // Ranking the previous query can outlast several exact searches.
          if (current(search))
            return { notes: await core.searchByMeaning(search.query, search.scope), search }
        },
        (next) => {
          if (!next || !current(next.search)) return
          setRelated((shown) =>
            shown ? { ...next, notes: keepUnchanged(shown.notes, next.notes) } : next,
          )
        },
        () => console.warn('W_SEMANTIC_SEARCH_FAILED'),
      )
      runSearch.current = latestOnly(
        async (search: Search) => {
          if (!current(search)) return
          try {
            return { ...(await core.search(search.query, search.scope)), search }
          } catch (error) {
            if (current(search)) {
              afterSearch.current = undefined
              failedSearch.current = search
            }
            throw error
          }
        },
        // Results that did not change keep their objects (and their rows their render).
        (next) => {
          if (!next || !current(next.search)) return
          setResults((shown) =>
            shown ? { ...next, found: keepUnchanged(shown.found, next.found) } : next,
          )
          runRelated(next.search)
        },
        () => console.warn('W_SEARCH_FAILED'),
      )
      // A query typed before the core started had no search to run, and the
      // lists may have loaded before this effect.
      rerunSearch()
    }
    // A UI test holds this back to type a search after the lists load but before it runs.
    const held = DEVOT_UI_TEST
      ? (globalThis as { devotHoldSearch?: Promise<void> }).devotHoldSearch
      : undefined
    if (held) void held.then(arm)
    else arm()
    // Indexing commits derived text without changing the note or reloading the lists.
    const refresh = coalesced(rerunSearch, DEFAULT_SEARCH_DELAY_MS)
    const indexed = bridgeEvent(
      {
        event: 'devot://attachment-text-changed',
        pageEvent: 'devot:attachment-text-changed',
        failed: () => console.warn('W_ATTACHMENT_TEXT_LISTEN_FAILED'),
      },
      () => {
        if (!pending.current && latestSearch.current.query.trim()) refresh()
      },
    )
    return () => {
      alive = false
      afterSearch.current = undefined
      indexed.stop()
      refresh.cancel()
      runSearch.current = undefined
    }
  }, [core, rerunSearch])
  const typed = useCallback((search: Search) => {
    afterSearch.current = undefined
    failedSearch.current = undefined
    const previous = latestSearch.current
    latestSearch.current = search
    // Keep rows steady between keystrokes only within the same scope.
    if (previous.scope !== search.scope && previous.query.trim()) {
      setResults(undefined)
      setRelated(undefined)
    }
    if (!search.query.trim()) return
    const finish = (cancel?: true) => {
      if (pending.current !== finish) return false
      pending.current = undefined
      clearTimeout(timer)
      if (!cancel) runSearch.current?.(search)
      return true
    }
    const timer = setTimeout(finish, searchDelay(search.query))
    pending.current = finish
    return () => {
      finish(true)
    }
  }, [])
  useEffect(() => {
    if (searchRequest === 0) return
    searchField.current?.focus()
    searchField.current?.select()
  }, [searchRequest])
  return {
    query,
    setQuery,
    ranSearch,
    setRanSearch,
    searchIn,
    setSearchIn,
    results,
    setResults,
    related,
    searchField,
    latestSearch,
    rerunSearch,
    submitSearch,
    typed,
    askSearchField,
  }
}

/** Runs the query typed in the view's scope, and counts a search once its results answer it. */
export function useSearchRuns(
  { query, results, typed }: ReturnType<typeof useSearch>,
  { scope: searchScope, inView }: { scope: SearchScope | undefined; inView: boolean },
) {
  useLayoutEffect(() => typed({ query, scope: searchScope }), [query, searchScope, typed])
  // A usage event once typing pauses and the results answer the query; results following a change, or the same query in the same place, are not a new search.
  const countedSearch = useRef('')
  useEffect(() => {
    if (!query.trim()) {
      countedSearch.current = ''
      return
    }
    if (results?.search.query !== query || results.search.scope !== searchScope) return
    const key = `${inView ? 'view' : 'all'}\n${query}`
    if (countedSearch.current === key) return
    const { found } = results
    const timer = setTimeout(() => {
      countedSearch.current = key
      track('search.run', {
        scope: inView ? 'view' : 'all',
        clauses: parseSearch(query).length,
        results: countBucket(found.length),
      })
    }, SEARCH_SETTLED_MS)
    return () => clearTimeout(timer)
  }, [query, results, inView, searchScope])
}
