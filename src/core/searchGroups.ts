import type { SearchClause } from './search'

export type SearchToken = SearchClause | '(' | ')' | 'OR'

// Keep both recursion and storage requests bounded. A partial expansion could drop a filter.
const MAX_BRANCHES = 12

/** Each branch can run as an ordinary conjunctive storage query. */
export function expandGroups(tokens: readonly SearchToken[]): SearchClause[][] | null {
  let at = 0
  function expression(): SearchClause[][] | null {
    const alternatives: SearchClause[][] = []
    for (;;) {
      let product: SearchClause[][] = [[]]
      const start = at
      while (at < tokens.length && tokens[at] !== ')' && tokens[at] !== 'OR') {
        const token = tokens[at++]!
        if (token === '(') {
          const inner = expression()
          if (!inner || tokens[at++] !== ')' || product.length * inner.length > MAX_BRANCHES)
            return null
          product = product.flatMap((left) => inner.map((right) => [...left, ...right]))
        } else if (typeof token !== 'string') {
          for (const branch of product) branch.push(token)
        }
      }
      if (at === start || alternatives.length + product.length > MAX_BRANCHES) return null
      alternatives.push(...product)
      if (tokens[at] !== 'OR') return alternatives
      at += 1
    }
  }
  const branches = expression()
  return at === tokens.length ? branches : null
}
