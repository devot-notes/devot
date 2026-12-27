import { validPropertyKey } from '../../core/propertyTypes'
import { MAX_SAVED_SEARCH_QUERY_CHARS } from '../../core/savedSearches'
import { parseSearch, quoteSearchPhrase, searchPlan } from '../../core/search'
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
  if (charCount(next) > MAX_SAVED_SEARCH_QUERY_CHARS) return
  const expected =
    !left || relation === 'or' ? [...before, [extra]] : before.map((branch) => [...branch, extra])
  const after = searchPlan(next).branches
  if (expected.length !== after.length) return
  for (const [i, branch] of expected.entries()) {
    const parsed = after[i]!
    if (parsed.length !== branch.length) return
    for (const [j, clause] of branch.entries()) {
      const found = parsed[j]!
      const group = clause.group === undefined ? undefined : clause.group + Number(wrap)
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
