import { toHtml } from 'hast-util-to-html'
import { expect, it } from 'vitest'
import { pageBody } from '../../src/core/htmlExport'
import { createPieceRenderer, renderPreview } from '../../src/core/preview'
import { labels, previewTexts, previewTree } from '../support/preview-html'

const issue = 'https://github.com/team-x/project.lib/issues/12'
const pull = 'https://github.com/team-x/project.lib/pull/23#discussion_r456'
const frame = (src: string) => `<iframe src="${src}"></iframe>`

it.each([
  [issue, 'issue'],
  [pull, 'pull'],
])(
  'shows %s as a local link even when remote embeds are enabled or already loaded',
  async (src, kind) => {
    const markdown = `Intro\n\n${frame(src)}`
    for (const loadRemoteEmbeds of [false, true]) {
      const tree = await renderPreview(markdown, {
        labels,
        loadedEmbeds: loadRemoteEmbeds ? [src] : [],
        loadRemoteEmbeds,
      })
      const html = toHtml(tree)
      expect(html).toContain('class="github-embed" data-source-line="3"')
      expect(html).toContain(`class="glyph github-${kind}"`)
      expect(html).toContain(`href="${src}"`)
      expect(html).not.toMatch(/<iframe|<img|<button|\ssrc=|data-embed-/)
    }
    expect(await previewTexts(markdown, 'a')).toEqual([src.slice('https://'.length)])
  },
)

it('keeps a supplied title as text and the real destination visible across export and print', async () => {
  const markdown = `<iframe title="Fix &lt;img src=x&gt; &amp; retry" src="${issue}" onload="bad()" srcdoc="bad()"></iframe>`
  const tree = await previewTree(markdown)
  const nonce = '0123456789abcdef0123456789abcdef'
  for (const options of [{}, { simple: true }, { print: true }]) {
    const { html, images } = pageBody(tree, { nonce, ...options })
    expect(images).toEqual([])
    expect(html).toContain(`href="${issue}"`)
    expect(html).toContain('Fix &#x3C;img src=x> &#x26; retry')
    expect(html).toContain('github.com/')
    expect(html).toContain('team-x/project.lib')
    expect(html).toContain('/issues/12')
    expect(html).not.toMatch(/<iframe|<img|<button|bad\(\)|srcdoc/)
  }
})

it('leaves plain URLs and Markdown links alone and never puts a card inside a link', async () => {
  const markdown = `${issue}\n\n[Review](${pull})\n\n<a href="https://example.com">${frame(issue)}</a>`
  const tree = await previewTree(markdown)
  expect(toHtml(tree)).not.toContain('github-embed')
  expect((await previewTexts(markdown, 'a')).slice(0, 2)).toEqual([issue, 'Review'])
})

it.each([
  'https://github.com.example.org/o/r/issues/1',
  'https://github.com@other.example/o/r/issues/1',
  'https://name@github.com/o/r/issues/1',
  'https://github.com:444/o/r/issues/1',
  'https://github.com/o/r/issues/0',
  'https://github.com/o/r/issues/01',
  'https://github.com/o/r/issues/1?tracking=tag',
  'https://github.com/o/r/issues/1#unexpected',
  'https://github.com/o/other/../r/issues/1',
  'https://github.com/o/r/issues/1/edit',
  'https://github.com/o/r/pull/1/files',
  'https://github.com/o%2Fr/pull/1',
  'https://github.com/o/r/blob/main/foo.ts',
])('keeps the normal click-to-load behavior for %s', async (src) => {
  const html = toHtml(await previewTree(frame(src)))
  expect(html).toContain('embed-placeholder')
  expect(html).not.toMatch(/github-embed|<iframe|<a /)
})

it('never offers a card link the external opener would reject', async () => {
  for (const src of [issue.replace('https:', 'http:'), issue + '9'.repeat(2048)]) {
    const html = toHtml(await previewTree(frame(src)))
    expect(html).not.toMatch(/github-embed|<iframe|<a /)
  }
})

it('updates the link when a rendered piece changes from an issue to a pull request', async () => {
  const render = createPieceRenderer({ pieceLength: 1 })
  const options = { labels, loadedEmbeds: [] }
  await render(`Intro\n\n${frame(issue)}\n\nEnd`, options)
  const pieces = await render(`Intro\n\n${frame(pull)}\n\nEnd`, options)
  const html = toHtml({ type: 'root', children: pieces.flatMap((piece) => piece.nodes ?? []) })
  expect(html).toContain(`href="${pull}"`)
  expect(html).not.toContain(issue)
})
