// Attachments use the same byte signatures and size limit as Rust's storage/files.rs.

import { UUID_V7_SOURCE } from './ids'

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_FILE_NAME_CHARS = 200

export interface FileMeta {
  id: string
  noteId: string
  name: string
}

export interface FileCopy {
  from: string
  to: string
}

export const FILE_ID_SOURCE = UUID_V7_SOURCE

const FILE_LINK = new RegExp(`devot://file/(${FILE_ID_SOURCE})(?![0-9a-f-])`, 'g')
const FILE_URI = new RegExp(`^devot://file/(${FILE_ID_SOURCE})$`)

export function fileUri(id: string): string {
  return `devot://file/${id}`
}

export const PAGE_FRAGMENT = /#page=([1-9][0-9]{0,6})$/

export function pdfLinkOf(url: string) {
  const match = PAGE_FRAGMENT.exec(url)
  const pdfId = fileIdOf(match ? url.slice(0, match.index) : url)
  if (!pdfId) return undefined
  return match ? { pdfId, page: Number(match[1]) } : { pdfId }
}

export function fileIdOf(url: string): string | undefined {
  return FILE_URI.exec(url)?.[1]
}

/** An ID that appears twice is listed twice. Anything after the ID, such as a size preset (`#half`), is not part of it. */
export function fileLinkSpans(markdown: string): { id: string; index: number }[] {
  if (!markdown.includes('devot://file/')) return []
  return Array.from(markdown.matchAll(FILE_LINK), (m) => {
    const id = m[1] as string
    return { id, index: m.index + m[0].length - id.length }
  })
}

export function fileLinks(markdown: string): string[] {
  return [...new Set(fileLinkSpans(markdown).map((span) => span.id))]
}

/** Attachments belong to one note, so a note made from another note's text needs its own copies. */
export function newFileCopies(markdown: string, newId: () => string): FileCopy[] {
  return fileLinks(markdown).map((from) => ({ from, to: newId() }))
}

export function replaceFileLinks(markdown: string, copies: readonly FileCopy[]): string {
  if (copies.length === 0 || !markdown.includes('devot://file/')) return markdown
  const ids = new Map(copies.map((c) => [c.from, c.to]))
  return markdown.replace(FILE_LINK, (uri, id: string) => {
    const to = ids.get(id)
    return to === undefined ? uri : fileUri(to)
  })
}

const ascii = (bytes: Uint8Array, start: number, text: string) =>
  [...text].every((c, i) => bytes[start + i] === c.charCodeAt(0))

/** Null when the bytes are no supported raster image. */
export function detectImage(bytes: Uint8Array): string | null {
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) {
    return 'image/png'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) return 'image/gif'
  if (bytes.length >= 12 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'image/webp'
  if (bytes.length >= 12 && ascii(bytes, 4, 'ftyp')) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12))
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    if (['heic', 'heix', 'mif1', 'msf1'].includes(brand)) return 'image/heic'
  }
  return null
}

export function detectAttachment(bytes: Uint8Array): string | null {
  if (ascii(bytes, 0, '%PDF-')) {
    const version = String.fromCharCode(...bytes.subarray(5, 8))
    if (!/^(?:1\.[0-7]|2\.0)$/.test(version)) return null
    // Readers look for the final end marker in the last 1024 bytes.
    return String.fromCharCode(...bytes.subarray(-1024)).includes('%%EOF')
      ? 'application/pdf'
      : null
  }
  return detectImage(bytes)
}

/** Returns the MIME type or throws an error code. */
export function checkUpload(meta: FileMeta, data: Uint8Array): string {
  const name = meta.name
  if (!name || [...name].length > MAX_FILE_NAME_CHARS || /\p{Cc}/u.test(name)) {
    throw new Error('E_FILE_NAME_INVALID')
  }
  if (data.length === 0 || data.length > MAX_FILE_BYTES) throw new Error('E_FILE_SIZE_INVALID')
  const mime = detectAttachment(data)
  if (!mime) throw new Error('E_FILE_TYPE_REFUSED')
  return mime
}

export function pdfLabel(name: string): string {
  return name.replace(/[[\]\\|*_~`<>&$]/g, (symbol) => '\\' + symbol) || 'PDF'
}

export function pdfMarkdown(name: string, id: string): string {
  return `[${pdfLabel(name)}](${fileUri(id)})`
}

export function attachmentMarkdown(meta: FileMeta, mime?: string): string {
  if (mime === 'application/pdf') return pdfMarkdown(meta.name, meta.id)
  const alt = meta.name.replace(/\.[^.]+$/, '').replace(/[[\]\\]/g, '')
  return `![${alt}](${fileUri(meta.id)})`
}
