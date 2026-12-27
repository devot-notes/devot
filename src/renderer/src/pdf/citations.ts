import { fileIdOf, fileUri } from '../../../core/files'
import { readFence, type Fence } from '../../../core/fences'
import { frontMatterEnd } from '../../../core/frontMatterHead'
import { isHtmlDocument } from '../../../core/htmlDocument'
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
  const lines = body.slice(start, at).split('\n')
  if (start > after && body[start - 1] !== '\n') lines.shift()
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
  return text.slice(0, isHighSurrogate(text.charCodeAt(LABEL - 1)) ? LABEL - 1 : LABEL)
}

/** Walk just the surrounding note on request. Keep line and link offsets in UTF-16. */
function scan(body: string, id: string, visit?: (ref: PageReference) => boolean) {
  const start = frontMatterEnd(body)
  const uri = fileUri(id)
  if (!fileIdOf(uri) || isHtmlDocument(body) || (!start && /^---[ \t]*\n/.test(body))) return false
  let fence: Fence | undefined
  let attached = false
  // Ordinary prose can be skipped in one scan. Inside a quoted fence,
  // every line matters because the end of the quote can close the fence.
  const marker = /```|~~~|devot:\/\/file\//g
  let lastCodeEnd = start
  let at = start
  while (at < body.length) {
    if (!fence?.depth) {
      marker.lastIndex = at
      const hit = marker.exec(body)
      if (!hit) break
      if (hit.index > at) at = Math.max(at, body.lastIndexOf('\n', hit.index - 1) + 1)
    }
    const lineStart = at
    const newline = body.indexOf('\n', at)
    const end = newline < 0 ? body.length : newline
    const line = body.slice(at, end)
    at = end + 1
    const parsed = readFence(line, fence)
    fence = parsed.fence
    if (parsed.code) {
      lastCodeEnd = at
      continue
    }
    let nearby: string | undefined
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
          const excerpt = (nearby ??= quoteBefore(body, lineStart, lastCodeEnd))
          const target = Number(page[1])
          const ref: PageReference = {
            page: target,
            label: excerpt || label.replace(/\\([^\p{L}\p{N}])/gu, '$1'),
          }
          if (excerpt && line === '[PDF · ' + target + '](' + uri + '#page=' + target + ')')
            ref.query = excerpt
          if (visit(ref)) return attached
        }
      }
      pos = line.indexOf(uri, pos + uri.length)
    }
  }
  return attached && (!fence || fence.depth > 0)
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
