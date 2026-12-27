// Loaded only for clipboard HTML that came without a text alternative.
// Parse as data. No clipboard node is attached to a live document.
import type { Nodes } from 'hast'
import { fromHtml } from 'hast-util-from-html'
import { defaultSchema, sanitize } from 'hast-util-sanitize'
import { htmlToMarkdown } from '../../../core/htmlImport'

const MEDIA = /<(?:img|picture|source|audio|video|svg|canvas|object|iframe|embed)\b/i
const LINE = new Set(['p', 'div', 'li', 'tr', 'blockquote', 'pre'])

function visibleText(node: Nodes): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element' && node.tagName === 'br') return '\n'
  if (!('children' in node)) return ''
  const content = node.children.map(visibleText).join('')
  return node.type === 'element' && LINE.has(node.tagName) && !content.endsWith('\n')
    ? content + '\n'
    : content
}

/** Keep literal code free of formatting. Attachments belong to the file paste path. */
export function clipboardHtml(html: string, literal: boolean): string | null {
  if (MEDIA.test(html)) return null
  if (literal) {
    const tree = sanitize(fromHtml(html, { fragment: true }), {
      ...defaultSchema,
      strip: ['style', 'title', 'script', 'template', 'noscript'],
    })
    const text = visibleText(tree)
    return text.trim() ? text.replace(/\n$/, '') : null
  }
  const converted = htmlToMarkdown(html)
  if (converted.dropped.length || !converted.markdown.trim()) return null
  return converted.markdown.replace(/\n$/, '')
}
