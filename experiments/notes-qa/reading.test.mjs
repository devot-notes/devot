import * as Y from 'yjs'
import { seedClient, seedState } from '../../src/core/notes/body'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { previewShape, previewTexts } from '../../tests/support/preview-html'
import { splitBlocks } from '../../src/core/preview/blocks'

const kit = process.env['DEVOT_READING_CONTROL']
if (!kit) throw Error('Set DEVOT_READING_CONTROL to the generated reading fixture')
/** @param {string} name */
const read = (name) => readFileSync(join(kit, name), 'utf8')

it('Devot renders the same escaped pipe, link, heading and soft break on the Find example', async () => {
  const md = read('original.md')
  expect(await previewTexts(md, 'h1')).toEqual(['Trial \u4e2d\u6587 \ud83d\ude80'])
  expect(await previewTexts(md, 'th')).toEqual(['Value', 'Link'])
  expect((await previewTexts(md, 'td'))[0]).toBe('a|b')
  expect(await previewShape(md)).toContain('<br></br>A:17')
})
it('Devot source column move changes the actual Preview and preserves literal fenced table text', async () => {
  const md = read('table.md'),
    moved = JSON.parse(read('table-expected.json'))[1].text
  expect(await previewTexts(md, 'th')).toEqual(['Item', 'Price'])
  expect(await previewTexts(moved, 'th')).toEqual(['Price', 'Item'])
  expect(await previewTexts(moved, 'td')).toContain('a|b')
  expect((await previewTexts(moved, 'code')).some((t) => t.includes('| A | B |'))).toBe(true)
})
it('the exact long-note opening includes prose, list, task, aligned table, code and quote', async () => {
  const md = read('page.md')
  expect(splitBlocks(md, 4096)).toHaveLength(1)
  const shape = await previewShape(md)
  expect((await previewTexts(md, 'code')).some((t) => t.includes('export const total'))).toBe(true)
  for (const part of [
    '<h2>Section 0',
    '<strong>bold',
    '<em>emphasis',
    '<code>code',
    'a nested task',
    '<th>Name',
    '<th>Price',
    '<td>apple',
    'A quote with',
  ])
    expect(shape).toContain(part)
})
it.each([0, 1, 2, 3])('fixture %i remains compatible with Devot seedState and retries', (i) => {
  const id = '01940000-0000-7000-8000-000000000001'
  const source = read('body-' + i + '.md')
  const { client, record } = JSON.parse(read('change-' + i + '.json'))
  expect(client).toBe(seedClient(id, source))
  const doc = new Y.Doc()
  Y.applyUpdate(doc, seedState(id, source))
  const change = Uint8Array.from(record.update)
  const structs = Y.decodeUpdate(change).structs
  expect(structs.length).toBeGreaterThan(0)
  expect(structs.every((item) => item.id.client !== client)).toBe(true)
  Y.applyUpdate(doc, change)
  Y.applyUpdate(doc, change)
  expect(doc.getText('body').toString()).toBe('X' + source)
  expect(doc.store.pendingStructs).toBeNull()
  expect(doc.store.pendingDs).toBeNull()
  doc.destroy()
})

it('the shipping local renderer retains formulas, literal fences, inline code and a link', async () => {
  const md =
    'Inline $x^2$ and `code`\n\n$$\n\\frac{a}{b}\n$$\n\n~~~js\nconst item=9\n~~~\n\n[Outside](https://example.invalid/)\n\n'
  expect(await previewTexts(md, 'math')).toHaveLength(2)
  expect(await previewTexts(md, 'mfrac')).toHaveLength(1)
  expect(await previewTexts(md, 'a')).toEqual(['Outside'])
  const code = await previewTexts(md, 'code')
  expect(code).toContain('code')
  expect(code.some((c) => c.includes('const item=9'))).toBe(true)
})
