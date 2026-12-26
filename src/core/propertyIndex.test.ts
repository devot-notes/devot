import { boundedHead } from './frontMatterHead'
import { describe, expect, it } from 'vitest'
import { createPropertyIndex, propertyEntries } from './properties'

describe('property index', () => {
  it('anchors typed properties at the last matching YAML key in the original Markdown', () => {
    const head =
      '---\r\ntitle: T\r\nlabel: 🚢\r\nx: 1\r\n"x": 2\r\ndone: false\r\nitems: [one, 2]\r\nempty:\r\n...'
    expect(propertyEntries(head + '\r\nBody')).toEqual([
      { key: 'label', value: '🚢', at: head.indexOf('label') },
      { key: 'x', value: 2, at: head.indexOf('"x"') },
      { key: 'done', value: false, at: head.indexOf('done') },
      { key: 'items', value: ['one', '2'], at: head.indexOf('items') },
      { key: 'empty', value: null, at: head.indexOf('empty') },
    ])
    expect(propertyEntries('---\nx: 1\nx: {a: b}\n---')).toEqual([])
    expect(propertyEntries('---\nx: [\n---')).toEqual([])
  })

  it('counts astral code points once at the head limit and never includes body fields', () => {
    const head = '---\nx: 🌱\n---'
    const limit = [...head].length
    expect(boundedHead(head + '\nx: false', limit)).toBe(head)
    expect(boundedHead(head, limit - 1)).toBeNull()
    expect(boundedHead(head + 'x', limit)).toBeNull()
    expect(boundedHead('Body', limit)).toBeNull()
  })

  it('keeps keys that share names with object internals as ordinary own properties', () => {
    const index = createPropertyIndex()
    const row = index.read({ a: '---\n__proto__: [a]\nconstructor: true\n---' }).a!
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype)
    expect(Object.hasOwn(row, '__proto__')).toBe(true)
    expect(row['__proto__']).toEqual(['a'])
    expect(row['constructor']).toBe(true)
  })

  it('keeps each requested head current and never returns a different scope', () => {
    const index = createPropertyIndex()
    const a = '---\nx: 1\n---'
    const b = '---\ny: [a, b]\n---'
    const first = index.read({ a, b })
    expect(index.read({ b })).toEqual({ b: { y: ['a', 'b'] } })
    expect(index.read({ a }).a).toBe(first.a)
    expect(index.read({ a: b })).toEqual({ a: { y: ['a', 'b'] } })
    expect(index.read({ a: '---\nx: [\n---' })).toEqual({ a: {} })
    expect(index.read({})).toEqual({})
    expect(index.read({ a }).a).not.toBe(first.a)
    expect(Object.isFrozen(first.b)).toBe(true)
    expect(Object.isFrozen(first.b?.y)).toBe(true)
  })

  it('evicts the least recently used head, skips oversized heads and rebuilds on demand', () => {
    const head = '---\nx: 1\n---'
    const index = createPropertyIndex(2 * head.length)
    const first = index.read({ a: head, b: head })
    index.read({ a: head })
    index.read({ c: head })
    expect(index.read({ a: head }).a).toBe(first.a)
    expect(index.read({ b: head }).b).not.toBe(first.b)
    const huge = '---\nx: ' + 'x'.repeat(100) + '\n---'
    expect(index.read({ huge }).huge).not.toBe(index.read({ huge }).huge)
    const before = index.read({ b: head })
    index.clear()
    expect(index.read({ b: head }).b).not.toBe(before.b)
  })
})
