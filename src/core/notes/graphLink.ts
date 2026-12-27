import { scanMarkdownTail } from '../markdownTail'
import { MAX_NOTE_LINKS, linkText, noteLinks, noteUri } from '../links'
import { isLowSurrogate } from '../text'

export function graphAddition(body: string, targetId: string, title: string) {
  if (!title || !scanMarkdownTail(body)) return null
  const existing = noteLinks(body)
  if (existing.includes(targetId) || existing.length >= MAX_NOTE_LINKS) return null
  // Titles are text, never additional entries in the note or attachment index.
  const link = '[' + linkText(title).replaceAll('://', '\\://') + '](' + noteUri(targetId) + ')'
  const gap = !body || body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n'
  const offset = Math.max(0, body.length - 180)
  const tail = body.slice(isLowSurrogate(body.charCodeAt(offset)) ? offset + 1 : offset).trimEnd()
  return { tail: offset ? '…' + tail : tail, addition: gap + link }
}
