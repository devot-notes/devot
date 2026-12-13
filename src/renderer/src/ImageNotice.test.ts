import { describe, expect, it } from 'vitest'
import { refusedImagesText } from './ImageNotice'

describe('the notice of images that could not be added', () => {
  it('says why, with the limit or the formats, never the code', () => {
    expect(refusedImagesText(['E_FILE_SIZE_INVALID'])).toBe(
      'An attachment could not be added. An attachment can be at most 10 MB, and not empty.',
    )
    expect(refusedImagesText(['E_FILE_TYPE_REFUSED', 'E_FILE_TYPE_REFUSED'])).toBe(
      '2 attachments could not be added. Attachments can be PNG, JPEG, GIF, WebP, AVIF, HEIC or PDF.',
    )
    expect(refusedImagesText(['E_FILE_NAME_INVALID'])).toBe(
      'An attachment could not be added. An attachment’s file name cannot be used.',
    )
    expect(refusedImagesText(['E_STORAGE_FULL'])).toBe(
      'An attachment could not be added. Storing failed.',
    )
  })

  it('gives every reason of a mixed batch once, in the order the images came', () => {
    expect(
      refusedImagesText(['E_FILE_SIZE_INVALID', 'E_FILE_TYPE_REFUSED', 'E_FILE_SIZE_INVALID']),
    ).toBe(
      '3 attachments could not be added. An attachment can be at most 10 MB, and not empty. Attachments can be PNG, JPEG, GIF, WebP, AVIF, HEIC or PDF.',
    )
  })

  it('says a reason that several codes share once', () => {
    expect(refusedImagesText(['E_STORAGE_FULL', 'E_IO'])).toBe(
      '2 attachments could not be added. Storing failed.',
    )
  })
})
