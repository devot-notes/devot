import { describe, expect, it } from 'vitest'
import { expectWithinBudget } from '../../tests/support/budget'
import { readFence } from './fences'

describe('readFence', () => {
  it('closes a fence on a line that ends with the CR of a CRLF', () => {
    const open = readFence('```\r', undefined).fence
    expect(open).toEqual({ mark: '`', size: 3, depth: 0 })
    expect(readFence('```\r', open)).toEqual({ fence: undefined, code: true })
    expect(readFence('```js\r', open)).toEqual({ fence: open, code: true })
  })
})

it('exits a nested quote before interpreting a shallower fence on the same line', () => {
  const nested = readFence('   >    >\t ~~~~ info', undefined).fence
  expect(nested).toEqual({ depth: 2, size: 4, mark: '~' })
  expect(readFence('> > > ~~~~', nested)).toEqual({ code: true, fence: nested })
  expect(readFence('>  ~~~', nested)).toEqual({
    code: true,
    fence: { depth: 1, size: 3, mark: '~' },
  })
  expect(readFence('> ~~~~', nested)).toEqual({
    code: true,
    fence: { depth: 1, size: 4, mark: '~' },
  })
  expect(readFence('>     ~~~', undefined)).toEqual({ code: false, fence: undefined })
})

it('scans ambiguous spaces between quote markers without retrying all partitions', (context) => {
  const line = '> '.repeat(22) + 'text'
  const start = performance.now()
  const result = readFence(line, undefined)
  const elapsed = performance.now() - start
  expect(result).toEqual({ code: false, fence: undefined })
  expectWithinBudget(context, elapsed, 16)
})
