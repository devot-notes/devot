import { expect, it } from 'vitest'
import { fileLinks, fileUri } from '../../../core/files'
import { noteLinks } from '../../../core/links'
import { citationBlock, pageReferences, citedPassages } from './citations'
const id = '019a0000-0000-7000-8000-000000000004'
const other = '019a0000-0000-7000-8000-000000000005'
const base = '[Report](' + fileUri(id) + ')'

it('appends a readable Markdown quote, preserving a page reference without creating links from the document', () => {
  const text = 'Start [hi](https://example.test) devot://note/' + other + '\n' + fileUri(other)
  const block = citationBlock(base, id, 10, text)!
  expect(block.startsWith('\n\n> Start')).toBe(true)
  expect(block.endsWith('[PDF · 10](' + fileUri(id) + '#page=10)')).toBe(true)
  expect(fileLinks(block)).toEqual([id])
  expect(noteLinks(block)).toEqual([])
  expect(citationBlock(base + block, id, 10, text)).toBeNull()
  expect(citationBlock(base + '\n\n', id, 2, 'Next')?.startsWith('> Next')).toBe(true)
})
it('refuses empty, detached and unsafe note targets', () => {
  for (const note of [
    '',
    'devot://file/' + id + '0',
    base + '\n~~~js\nx',
    '---\n' + base,
    '<!DOCTYPE html>\n<html>' + base + '</html>',
  ])
    expect(citationBlock(note, id, 1, 'text')).toBeNull()
  expect(citationBlock(base, id, 1, '  ')).toBeNull()
  expect(citationBlock(base, id, -1, 'bad')).toBeNull()
})
it('lists only real page links belonging to this file in reading order with bounded labels', () => {
  const body = [
    base,
    citationBlock(base, id, 3, 'Hello **world**\nNext'),
    citationBlock(base, id, 2, 'Field'),
    '[Old](' + fileUri(id) + '#page=55)',
    '[Other](' + fileUri(other) + '#page=3)',
    '[bad](' + fileUri(id) + '#page=1x)',
    '~~~',
    '[Example](' + fileUri(id) + '#page=1)',
    '~~~',
  ].join('\n\n')
  const list = pageReferences(body, id, 5)
  expect(list.items.map((r) => r.page)).toEqual([2, 3])
  expect(list.items[0]?.label).toBe('Field')
  expect(list.items[1]?.label).toContain('Hello **world**')
  expect(list.partial).toBe(false)
})
it('caps note references and does not load an arbitrarily long quote into a label', () => {
  const body =
    base + ('> ' + 'a'.repeat(200) + '\n\n[PDF · 1](' + fileUri(id) + '#page=1)\n\n').repeat(1000)
  const list = pageReferences(body, id, 5)
  expect(list.items.length).toBeLessThan(1000)
  expect(list.partial).toBe(true)
  expect(list.items.at(-1)?.label.length).toBeLessThan(200)
})

it('ignores fenced examples, including quoted ones, without skipping the next real link', () => {
  const example = '[Sample](' + fileUri(id) + '#page=1)'
  const real = '[Read](' + fileUri(id) + '#page=2)'
  for (const lead of [
    '~~~\n' + example + '\n~~~\n',
    '> ~~~\n> ' + example + '\n',
    '> ~~~\n> text\n' + example + '\n',
  ]) {
    const items = pageReferences(lead + real, id, 3).items
    expect(items.at(-1)).toEqual({ page: 2, label: 'Read' })
    expect(items).toHaveLength(lead.includes('text') ? 2 : 1)
  }
  expect(citationBlock('~~~\n' + example + '\n~~~\n', id, 1, 'test')).toBeNull()
})

it('seeds text search only for a paired quote and its generated reference', () => {
  const text = '1. Wetland [x] https://example.test\n**draft**'
  const quote = citationBlock(base, id, 1, text)!
  const standalone = '> unrelated\n\n[Paper](' + fileUri(id) + '#page=1)'
  const long = citationBlock(base, id, 2, 'a'.repeat(139) + '\u{1f30d}' + 'b'.repeat(800))!
  const { items } = pageReferences([base, quote, standalone, long].join('\n\n'), id, 2)
  expect(items[0]?.query).toBe(text.replace('\n', ' '))
  expect(items[1]?.query).toBeUndefined()
  expect(items[2]?.query).toBe('a'.repeat(139))
})

it('recovers complete passages from canonical references without saving a second index', () => {
  const long = 'Delta [A] **bold**\n' + 'z'.repeat(400)
  const first = citationBlock(base, id, 2, long)!
  const otherPage = citationBlock(base, id, 1, 'Morning')!
  const body = base + first + otherPage + '\n\n> Sample\n\n[Old](' + fileUri(id) + '#page=1)'
  expect(citedPassages(body, id, 2)).toEqual(
    new Map([
      [2, [long.replace('\n', ' ')]],
      [1, ['Morning']],
    ]),
  )
  expect(citedPassages(body, other, 2).size).toBe(0)
  expect(citedPassages(base + otherPage, id, 2).has(2)).toBe(false)
})

it('keeps generated quote text and page offsets across imported line endings', () => {
  const block = citationBlock(base, id, 2, 'Two lines\nand a reference')!
  for (const newline of ['\r', '\r\n']) {
    const body = ('<pre>\n</pre>\n\n' + base + block).replaceAll('\n', newline)
    expect(citedPassages(body, id, 3).get(2)).toEqual(['Two lines and a reference'])
    expect(pageReferences(body, id, 3).items[0]?.query).toBe('Two lines and a reference')
  }
})
