import { expect, it } from 'vitest'
import { fileUri } from '../../src/core/files'
import { graphAddition } from '../../src/core/notes/graphLink'
import { citationBlock, pageReferences } from '../../src/renderer/src/pdf/citations'
import { expectWithinBudget } from '../support/budget'
import { previewTexts } from '../support/preview-html'

const file = '019a0000-0000-7000-8000-000000000004'
const target = '019a0000-0000-7000-8000-000000000005'
const base = '[Report](' + fileUri(file) + ')'
const quote = (body: string) => citationBlock(body, file, 2, 'Passage')
const link = (body: string) => graphAddition(body, target, 'Destination')

it.each([
  '<!-- unfinished',
  '  <Pre class="code">\nline',
  '<SCRIPT>\n</script >',
  '<textarea>',
  '<style',
  '<script/>',
  '<textarea/>',
  '<script></style>',
  '<title>',
  '<xmp>',
  '<iframe>',
  '<noembed>',
  '<plaintext>text</plaintext>',
  '<template>\n<template>\n</template>',
  '<select>',
  '<div><script>',
  '<?xml',
  '<!DOCTYPE svg',
  '<![CDATA[<not closed>\n\n',
  '$$\na+b',
  '$$$ math\n$$',
  '~~~js\n<!--\n~~~~ more',
])('refuses hidden additions after %s', async (opening) => {
  const body = base + '\n\n' + opening
  expect(await previewTexts(body + '\n\n[Destination](https://example.test)', 'a')).not.toContain(
    'Destination',
  )
  expect(quote(body)).toBeNull()
  expect(link(body)).toBeNull()
})

it.each([
  '~~~html\n<!--\n~~~',
  '<!--\n~~~\n-->',
  '<PRE>~~~\n~~~\n</pre>',
  '<style>\n\n</STYLE>',
  '<title>A title</title>',
  '<div><script>example</script></div>',
  '<template><template></template></template>',
  '<select><option>word</option></select>',
  'Inline <script>',
  'A literal <title>',
  '<?xml version="1.0"?>',
  '<![CDATA[ example ]]>',
  '$$\n<!--\n$$',
  '$$ inline $$',
  '> ~~~html\n> <!--',
  'Use `<!--` here',
  '    <!--',
  '<div>ordinary block',
])('keeps both additions readable after %s', async (closed) => {
  const body = base + '\n\n' + closed
  const block = quote(body)
  const change = link(body)
  expect(block).not.toBeNull()
  expect(change).not.toBeNull()
  expect(await previewTexts(body + block + change!.addition, 'a')).toEqual([
    'Report',
    'PDF · 2',
    'Destination',
  ])
})

it('ignores markers in completed metadata and blocks unfinished metadata across line endings', () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const header = ['---', 'info: <!--', '...', ''].join(newline)
    const body = header + base
    expect(quote(body)).not.toBeNull()
    expect(link(body)).not.toBeNull()
    const draft = ['---', 'key: test', base].join(newline)
    expect(link(draft)).toBeNull()
    expect(quote(draft)).toBeNull()
  }
})

it('does not count example file links in raw HTML or math as attachments or citations', () => {
  const ref = '[Example](' + fileUri(file) + '#page=1)'
  for (const hidden of [
    '<!--\n' + ref + '\n-->',
    '<pre>\n' + ref + '\n</pre>',
    '$$\n' + ref + '\n$$',
  ]) {
    expect(quote(hidden)).toBeNull()
    const body = hidden + '\n\n' + base
    expect(pageReferences(body + quote(body), file, 3).items).toEqual([
      { page: 2, label: 'Passage', query: 'Passage' },
    ])
  }
})

it('skips long stretches of blank lines until the actual block boundary', (context) => {
  const gap = '\n'.repeat(500_000)
  const body = base + '\n\n<!--' + gap + '-->'
  const start = performance.now()
  const result = quote(body)
  const elapsed = performance.now() - start
  expect(result).not.toBeNull()
  expectWithinBudget(context, elapsed, 16)
  expect(quote(body.slice(0, -3))).toBeNull()
})
