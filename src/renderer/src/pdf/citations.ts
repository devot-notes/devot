import { fileIdOf, fileUri } from '../../../core/files'
import { scanMarkdownTail } from '../../../core/markdownTail'
import { isHighSurrogate } from '../../../core/text'
import { quotePage } from './text'

interface PageReference {
  page: number
  label: string
  query?: string
}
const MAX_REFERENCES = 200
const LABEL = 140

function quoteBefore(body: string, at: number, after: number) {
  const start = Math.max(after, at - 4096)
  const lines = body.slice(start, at).split(/\r\n?|\n/)
  if (start > after && body[start - 1] !== '\n' && body[start - 1] !== '\r') lines.shift()
  lines.pop()
  if (lines.at(-1) === '') lines.pop()
  let index = lines.length
  while (index && lines[index - 1]!.startsWith('>')) index--
  const text = lines
    .slice(index)
    .map((l) => l.slice(1).trim())
    .join(' ')
    .trim()
    .replace(/\\([^\p{L}\p{N}])/gu, '$1')
  return {
    label: text.slice(0, isHighSurrogate(text.charCodeAt(LABEL - 1)) ? LABEL - 1 : LABEL),
    text: index === 0 && start > after ? '' : text,
  }
}

/** Walk just the surrounding note on request. Keep line and link offsets in UTF-16. */
function scan(body: string, id: string, visit?: (ref: PageReference, passage: string) => boolean) {
  const uri = fileUri(id)
  if (!fileIdOf(uri)) return false
  let attached = false
  const safe = scanMarkdownTail(body, (line, lineStart, afterBlock) => {
    let nearby: ReturnType<typeof quoteBefore> | undefined
    let pos = line.indexOf(uri)
    while (pos >= 0) {
      const rest = line.slice(pos + uri.length, pos + uri.length + 16)
      if (!/^[0-9a-f-]/.test(rest)) attached = true
      if (visit && line.slice(pos - 2, pos) === '](') {
        const page = /^#page=([1-9][0-9]{0,6})\)/.exec(rest)
        if (page) {
          const label = line
            .slice(Math.max(0, pos - LABEL - 2), pos - 2)
            .split('[')
            .at(-1)!
          const { label: excerpt, text } = (nearby ??= quoteBefore(body, lineStart, afterBlock))
          const target = Number(page[1])
          const ref: PageReference = {
            page: target,
            label: excerpt || label.replace(/\\([^\p{L}\p{N}])/gu, '$1'),
          }
          if (excerpt && line === '[PDF · ' + target + '](' + uri + '#page=' + target + ')')
            ref.query = excerpt
          if (visit(ref, ref.query ? text : '')) return true
        }
      }
      pos = line.indexOf(uri, pos + uri.length)
    }
    return false
  })
  return attached && safe
}

// Rebuild from the note only while the transcript is open. Deleting a
// quotation removes its highlight without leaving a second copy behind.
export function citedPassages(body: string, id: string, total: number) {
  const pages = new Map<number, string[]>()
  let count = 0
  scan(body, id, (ref, text) => {
    if (!text || ref.page > total) return false
    const list = pages.get(ref.page) ?? []
    list.push(text)
    pages.set(ref.page, list)
    return ++count >= MAX_REFERENCES
  })
  return pages
}

export function pageReferences(body: string, id: string, total: number) {
  const items: PageReference[] = []
  let partial = false
  scan(body, id, (ref) => {
    if (ref.page > total) return false
    if (items.length >= MAX_REFERENCES) {
      partial = true
      return true
    }
    items.push(ref)
    return false
  })
  items.sort((a, b) => a.page - b.page)
  return { items, partial }
}

export function citationBlock(body: string, id: string, page: number, text: string) {
  if (!text.trim() || !Number.isInteger(page) || page < 1 || page > 9999999 || !scan(body, id))
    return null
  // Keep document text literal, including local URI schemes recognized by the link index.
  const quote = quotePage(id, page, text)
  const at = quote.lastIndexOf('\n\n')
  const block = quote.slice(0, at).replaceAll('://', '\\://') + quote.slice(at)
  if (body.endsWith(block)) return null
  const gap = body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n'
  return gap + block
}
