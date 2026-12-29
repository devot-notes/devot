import { readFence, type Fence } from './fences'
import { frontMatterEnd } from './frontMatterHead'
import { isHtmlDocument } from './htmlDocument'

// Most HTML blocks stop at a blank line. Raw text and elements such as
// template or select can also hide following links in the rendered tree.
const OPAQUE_TAG =
  /<(\/?)(pre|script|style|textarea|title|xmp|iframe|noembed|plaintext|template|select)(?=[ \t/>]|$)/gi

function htmlBlocks() {
  let until: RegExp | undefined
  let raw: string | undefined
  let templates = 0
  const open = () => !!until || !!raw || templates > 0
  function read(line: string) {
    let inside = open()
    if (!inside && !/^ {0,3}</.test(line)) return false
    if (!inside) {
      if (/^ {0,3}<!--/.test(line)) until = /-->/
      else if (/^ {0,3}<\?/.test(line)) until = /\?>/
      else if (/^ {0,3}<!\[CDATA\[/.test(line)) until = /\]\]>/
      else if (/^ {0,3}<![a-z]/i.test(line)) until = />/
    }
    if (until) {
      if (until.test(line)) until = undefined
      return true
    }
    for (const match of line.matchAll(OPAQUE_TAG)) {
      const name = match[2]!.toLowerCase()
      if (match[1]) {
        if (line[match.index + match[0].length] !== '>') continue
        // In HTML the plaintext element consumes the remainder of the document.
        if (raw === name && name !== 'plaintext') raw = undefined
        else if (!raw && name === 'template' && templates) templates--
      } else if (!raw) {
        if (name === 'template') templates++
        else raw = name
        inside = true
      }
    }
    return inside
  }
  return { open, read }
}

/** Can a block appended after a blank line be read as Markdown? Optionally
 * visit local link lines outside opaque blocks, with original UTF-16 offsets.
 * Returning true stops the walk early, leaving the tail unverified. */
export function scanMarkdownTail(
  body: string,
  visitLink?: (line: string, offset: number, afterBlock: number) => boolean,
): boolean {
  const start = frontMatterEnd(body)
  if (isHtmlDocument(body) || (!start && /^---[ \t]*[\r\n]/.test(body))) return false

  let fence: Fence | undefined
  const html = htmlBlocks()
  let math = 0
  function literal(line: string) {
    if (html.open()) return html.read(line)
    if (math) {
      const close = /^ {0,3}(\${2,})[ \t]*$/.exec(line)
      if (close && close[1]!.length >= math) math = 0
      return true
    }
    const parsed = readFence(line, fence)
    fence = parsed.fence
    if (parsed.code || html.read(line)) return true
    math = /^ {0,3}(\${2,})[^$]*$/.exec(line)?.[1]?.length ?? 0
    return math > 0
  }

  let afterBlock = start
  const marker = /```|~~~|\$\$|<|devot:\/\//g
  const markup = /[<>]/g
  const breaks = /\r\n?|\n/g
  const lfOnly = !body.includes('\r')
  let at = start
  while (at < body.length) {
    // Only quoted fences can end on a line without a marker. Rewind at
    // most to the start of that line, then advance past it in one step.
    if (!fence?.depth) {
      const seek = html.open() ? markup : marker
      seek.lastIndex = at
      const hit = seek.exec(body)
      if (!hit) break
      if (hit.index > at) {
        if (lfOnly) at = body.lastIndexOf('\n', hit.index - 1) + 1
        else {
          let from = hit.index
          while (from > at && body[from - 1] !== '\n' && body[from - 1] !== '\r') from--
          at = from
        }
      }
    }
    const offset = at
    breaks.lastIndex = at
    const end = breaks.exec(body)?.index ?? body.length
    const line = body.slice(offset, end)
    at = breaks.lastIndex || body.length
    if (literal(line)) afterBlock = at
    else if (visitLink && line.includes('devot://') && visitLink(line, offset, afterBlock))
      return false
  }
  return !html.open() && !math && (!fence || fence.depth > 0)
}
