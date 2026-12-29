import { validPropertyKey } from '../../core/propertyTypes'
import { MAX_SAVED_SEARCH_QUERY_CHARS } from '../../core/savedSearches'
import { parseSearch, quoteSearchPhrase, searchPlan, type SearchClause } from '../../core/search'
import { charCount } from '../../core/text'

export type Relation = 'and' | 'or' | 'exclude'
export type TextField = 'title' | 'body' | 'task' | 'property'

export function textCondition(field: TextField, text: string): string | undefined {
  const value = text.trim()
  if (!value || (field === 'property' && !validPropertyKey(value.split('=', 1)[0]!))) return
  const token = field + ':' + quoteSearchPhrase(value)
  const [clause, ...extra] = parseSearch(token)
  if (!extra.length && clause?.field === field && clause.value === value) return token
}

/**
 * Editing an existing expression must keep its grouping. If insertion would
 * change a literal into an operator, consume a partial quote or hit the parser's
 * limits, leave the original query alone for the user to edit directly.
 */
export function appendCondition(
  query: string,
  token: string,
  relation: Relation,
): string | undefined {
  const original = query.trim()
  const addition = relation === 'exclude' ? '-' + token : token
  const [extra, ...other] = parseSearch(addition)
  if (!extra || other.length || extra.field === 'any') return
  const before = searchPlan(original).branches
  const wrap = before.length > 1 && relation !== 'or'
  const left = wrap ? '(' + original + ')' : original
  const next = left ? left + (relation === 'or' ? ' OR ' : ' ') + addition : addition
  const expected =
    !left || relation === 'or' ? [...before, [extra]] : before.map((branch) => [...branch, extra])
  return checkedQuery(next, expected, Number(wrap))
}

/** Put the sidebar's tag filters first so the search field can show removable
 * pills. Preserve every existing alternative, including range field groups. */
export function prependTagConditions(query: string, tokens: readonly string[]): string | undefined {
  if (!tokens.length) return query
  const extra: SearchClause[] = []
  for (const token of tokens) {
    const [clause, ...rest] = parseSearch(token)
    if (
      rest.length ||
      !clause ||
      clause.negate ||
      (clause.field !== 'tag' && clause.field !== 'tagId')
    )
      return
    extra.push(clause)
  }
  const prefix = tokens.join(' ') + ' '
  const before = searchPlan(query).branches
  const wrap = before.length > 1
  const next = prefix + (wrap ? '(' + query + ')' : query)
  const expected = before.length ? before.map((branch) => [...extra, ...branch]) : [extra]
  return checkedQuery(next, expected, prefix.length + Number(wrap))
}

function checkedQuery(next: string, expected: SearchClause[][], shift: number) {
  if (charCount(next) > MAX_SAVED_SEARCH_QUERY_CHARS) return
  const after = searchPlan(next).branches
  if (expected.length !== after.length) return
  for (const [i, branch] of expected.entries()) {
    const parsed = after[i]!
    if (parsed.length !== branch.length) return
    for (const [j, clause] of branch.entries()) {
      const found = parsed[j]!
      const group = clause.group === undefined ? undefined : clause.group + shift
      if (
        found.field !== clause.field ||
        found.negate !== clause.negate ||
        found.value !== clause.value ||
        found.group !== group
      )
        return
    }
  }
  return next
}
