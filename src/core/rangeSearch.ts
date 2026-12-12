// Browser and test-store counterpart of storage/search/ranges.rs.
import { parser, Table } from '@lezer/markdown'
import { frontMatterEnd } from './frontMatterHead'
import { bodyExcerpt, foldText, isRangeField } from './search'
import type { NoteQuery, TextCondition } from './storage'

const markdown = parser.configure([Table])
interface RangeQuery {
  field: TextCondition['field']
  group?: number
  exclude: boolean
  terms: { value: string; negate: boolean }[]
}

export function rangeGroups(query: NoteQuery) {
  const groups: RangeQuery[] = []
  for (const condition of query.text) {
    const { field, group, negate, value } = condition
    if (!isRangeField(field)) continue
    const term = { value: foldText(value), negate: group !== undefined && negate }
    const existing =
      group === undefined ? undefined : groups.find((g) => g.field === field && g.group === group)
    if (existing) existing.terms.push(term)
    else
      groups.push({
        field,
        ...(group !== undefined ? { group } : {}),
        exclude: group === undefined && negate,
        terms: [term],
      })
  }
  return groups
}

export function matchingRange(body: string, query: RangeQuery) {
  const text = body.slice(frontMatterEnd(body))
  const accepts = (candidate: string) => {
    if (!candidate.trim()) return false
    const folded = foldText(candidate)
    return query.terms.every((t) => folded.includes(t.value) !== t.negate)
  }
  if (query.field === 'line') return text.split(/[\r\n]/).find(accepts)
  let start = 0
  let match: string | undefined
  markdown.parse(text.replace(/\r(?!\n)/g, '\n')).iterate({
    enter(node) {
      if (match !== undefined) return false
      const heading = /^(ATX|Setext)Heading/.test(node.name)
      if (query.field === 'section') {
        if (heading) {
          const part = text.slice(start, node.from)
          if (accepts(part)) match = part
          start = node.from
        }
      } else if (
        heading ||
        ['Paragraph', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'Table'].includes(node.name)
      ) {
        const part = text.slice(node.from, node.to)
        if (accepts(part)) match = part
        return false
      }
    },
  })
  if (match === undefined && query.field === 'section' && accepts(text.slice(start)))
    return text.slice(start)
  return match
}

export function rangeExcerpt(body: string, groups: RangeQuery[]) {
  for (const group of groups) {
    if (group.exclude) continue
    const part = matchingRange(body, group)
    if (part)
      return bodyExcerpt(
        part,
        group.terms.filter((t) => !t.negate).map((t) => t.value),
      )
  }
  return undefined
}
