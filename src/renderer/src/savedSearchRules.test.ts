import { expect, it } from 'vitest'
import { MAX_SEARCH_TERMS, parseSearch, searchPlan } from '../../core/search'
import { appendCondition, textCondition } from './savedSearchRules'

it('applies a new filter to every existing alternative without changing scope', () => {
  const all = appendCondition('plan OR week', 'status:active', 'and')
  expect(all).toBe('(plan OR week) status:active')
  expect(searchPlan(all!).branches.map((b) => b.map((c) => c.value))).toEqual([
    ['plan', 'active'],
    ['week', 'active'],
  ])
  const scoped = appendCondition('line:(red blue) OR sunset', 'tag:"Due Soon"', 'exclude')
  expect(scoped).toBe('(line:(red blue) OR sunset) -tag:"Due Soon"')
  expect(appendCondition('plan status:active', 'has:todo', 'or')).toBe(
    'plan status:active OR has:todo',
  )
  expect(appendCondition('  ', 'pinned:true', 'exclude')).toBe('-pinned:true')
})

it('quotes arbitrary text and refuses clauses that would truncate or change the typed query', () => {
  const raw = 'review OR "check this"'
  const token = textCondition('body', raw)
  expect(parseSearch(token!)).toEqual([{ field: 'body', value: raw, negate: false }])
  expect(textCondition('title', 'x'.repeat(180))).toBeUndefined()
  expect(textCondition('property', 'status=active')).toBeUndefined()
  expect(textCondition('property', 'due day=Thu')).toBe('property:"due day=Thu"')
  expect(appendCondition('x', 'status:not_real', 'and')).toBeUndefined()
  expect(appendCondition('x', 'status:active tag:unwanted', 'and')).toBeUndefined()
  expect(appendCondition('x '.repeat(MAX_SEARCH_TERMS), 'pinned:true', 'and')).toBeUndefined()
  expect(appendCondition('"unfinished', 'pinned:true', 'and')).toBeUndefined()
})
