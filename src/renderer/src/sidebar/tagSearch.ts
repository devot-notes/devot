import { groupedDraft, searchPlan, tagClause } from '../../../core/search'
import type { TagRecord } from '../../../core/storage'
import { charCount } from '../../../core/text'
import { prependTagConditions } from '../savedSearchRules'
import { matchingSearchTag, removeSearchPill } from '../searchPills'

export interface TagSearch {
  base: string
  ids: readonly string[]
}

type Tag = Pick<TagRecord, 'id' | 'name'>

/** Only positive, unambiguous terms common to every alternative can be
 * toggled. Inside a group, removing a term could leave an empty branch. */
export function readTagSearch(query: string, tags: readonly Tag[]): TagSearch {
  if (!/(?:tag(?:id)?:|#)/i.test(query)) return { base: query, ids: [] }
  const { spans, branches } = searchPlan(query)
  const grouped = groupedDraft(query)
  const ids = new Set<string>()
  const remove = []
  let end = 0
  for (const span of spans) {
    const { clause, start } = span
    if (grouped && query.slice(end, start).trim()) break
    if (clause.negate || !branches.every((branch) => branch.includes(clause))) continue
    const id =
      clause.field === 'tagId'
        ? clause.value
        : clause.field === 'tag' || clause.field === 'hashtag'
          ? matchingSearchTag(tags, clause.value, 'unique')?.id
          : undefined
    if (!id) continue
    ids.add(id)
    remove.push(span)
    end = span.end
  }
  let base = query
  for (const span of remove.reverse()) base = removeSearchPill(base, span)
  return { base: remove.length ? base.trimEnd() : base, ids: [...ids] }
}

/** Keep the ID when names collide, a name cannot be quoted, or an active
 * tag has disappeared. Deleting a tag must not silently widen a search. */
export function writeTagSearch(search: TagSearch, tags: readonly Tag[]) {
  const ids = [...new Set(search.ids)]
  const tokens = ids.map((id) => {
    const tag = tags.find((item) => item.id === id)
    return tag && matchingSearchTag(tags, tag.name, 'unique') ? tagClause(tag) : 'tagId:' + id
  })
  const text = prependTagConditions(search.base, tokens)
  if (text !== undefined) return text
  const compact = tokens.map((token, i) => {
    const byId = 'tagId:' + ids[i]!
    return charCount(token) > byId.length ? byId : token
  })
  if (compact.some((token, i) => token !== tokens[i]))
    return prependTagConditions(search.base, compact)
}
