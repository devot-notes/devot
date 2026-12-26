import { describe, expect, it } from 'vitest'
import { dbChanged, loadedAny, NOTES_LOADED, widened } from './externalChanges'

const loaded = (detail?: readonly string[]) => new CustomEvent(NOTES_LOADED, { detail })

describe('widened', () => {
  it('gathers the notes the writes named', () => {
    const first = widened(undefined, dbChanged(['a']).detail)
    expect(first).toEqual(new Set(['a']))
    expect(widened(first, dbChanged(['b']).detail)).toEqual(new Set(['a', 'b']))
  })

  it('takes everything once any write does not name its notes', () => {
    expect(widened(new Set(['a']), dbChanged().detail)).toBe('all')
    expect(widened('all', dbChanged(['b']).detail)).toBe('all')
    expect(widened(undefined, { notes: 'a' })).toBe('all')
  })
})

describe('loadedAny', () => {
  it('hears a reload of any of the notes, or one that names none', () => {
    expect(loadedAny(loaded(['a', 'b']), ['b', 'c'])).toBe(true)
    expect(loadedAny(loaded(['a']), ['c'])).toBe(false)
    expect(loadedAny(loaded([]), ['c'])).toBe(false)
    expect(loadedAny(loaded(), ['c'])).toBe(true)
  })
})

it('combines duplicate notifications across producers and bounds the patch scope', () => {
  const first = widened(undefined, dbChanged(['a', 'a'], 'api').detail)
  const second = widened(first, dbChanged(['a', 'b'], 'mirror').detail)
  expect(second).toEqual(new Set(['a', 'b']))
  expect(widened(second, dbChanged(undefined, 'peer').detail)).toBe('all')
  expect(widened(second, dbChanged(undefined, 'sync').detail)).toBe('all')
  expect(widened(second, { notes: [''] })).toBe('all')
  const batch = Array.from({ length: 500 }, (_, i) => String(i))
  expect(widened(second, { notes: batch })).toBe('all')
  expect(widened(undefined, { notes: batch })).toEqual(new Set(batch))
})
