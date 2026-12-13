// The original bytes go directly to storage; only the Markdown link goes to the core worker.
import { errorCode } from '../../core/errors'
import { attachmentMarkdown, checkUpload, MAX_FILE_BYTES } from '../../core/files'
import { createIdGenerator } from '../../core/ids'
import { isSvgName } from '../../core/svg'
import { storage } from './core-client'
import { traceNoteSwitch } from './noteSwitchTrace'
import { svgAsPng } from './svgImage'

const newId = createIdGenerator()

export const isAttachmentType = (type: string) =>
  type.startsWith('image/') || type === 'application/pdf'
export const isAttachment = (f: File) =>
  isAttachmentType(f.type) || isSvgName(f.name) || /\.pdf$/i.test(f.name)

export interface StoredAttachments {
  links: string
  refused: string[]
}

/**
 * Stores each attachment for the note. A file that could not be stored is
 * skipped, logged by code and listed in `refused`, for the window to report.
 */
export async function storeAttachments(
  noteId: string,
  files: readonly File[],
): Promise<StoredAttachments> {
  const lines: string[] = []
  const refused: string[] = []
  for (const file of files) {
    let meta = { id: newId(), noteId, name: file.name || 'image' }
    try {
      // Refused here what Rust would refuse, before the bytes are sent.
      if (file.size > MAX_FILE_BYTES) throw new Error('E_FILE_SIZE_INVALID')
      let data: Uint8Array
      if (file.type === 'image/svg+xml' || isSvgName(file.name)) {
        const png = await svgAsPng(meta.name, await file.text())
        meta = { ...meta, name: png.name }
        data = png.data
      } else {
        data = new Uint8Array(await file.arrayBuffer())
      }
      const mime = checkUpload(meta, data)
      traceNoteSwitch('attachment:writing', noteId)
      await storage.putFile(meta, data)
      traceNoteSwitch('attachment:stored', noteId)
      lines.push(attachmentMarkdown(meta, mime))
    } catch (error) {
      const code = errorCode(error)
      console.warn('W_ATTACHMENT_REFUSED', code)
      refused.push(code)
    }
  }
  return { links: lines.join('\n'), refused }
}
