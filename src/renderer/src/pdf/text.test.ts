import { describe, expect, it, vi } from 'vitest'
import {
  findMatch,
  pageReader,
  pageCache,
  pageMatches,
  quotePage,
  readPage,
  MAX_PAGE_CHARS,
  MAX_PAGE_ITEMS,
} from './text'

function assemblePage(items: { str: string; hasEOL?: boolean }[]) {
  return readPage({
    streamTextContent: () =>
      new ReadableStream({
        start(stream) {
          stream.enqueue({ items })
          stream.close()
        },
      }),
    cleanup: () => true,
  })
}
describe('PDF text', () => {
  it('preserves split words, line breaks and the offsets of literal Unicode matches', async () => {
    const page = await assemblePage([
      { str: 'Lab (A)   wet' },
      { str: 'land', hasEOL: true },
      { str: '  Survey  ' },
      { str: '🦆' },
    ])
    expect(page).toEqual({ text: 'Lab (A) wetland\nSurvey 🦆', partial: false })
    expect(pageMatches(page.text, '  wetland   SURVEY ')).toEqual([8])
    expect(pageMatches(page.text, '(a)')).toEqual([4])
    expect(pageMatches('Abc A.b abc a.b', 'a.b')).toEqual([4, 12])
    expect(pageMatches('a.*b', '.*')).toEqual([1])
    expect(pageMatches('abc', '  ')).toEqual([])
  })
  it('limits both text and item count and never cuts through a surrogate pair', async () => {
    const page = await assemblePage([{ str: 'a'.repeat(MAX_PAGE_CHARS - 1) + '🦆' }])
    expect(page.text).toBe('a'.repeat(MAX_PAGE_CHARS - 1))
    expect(page.partial).toBe(true)
    const empty = await assemblePage(
      Array.from({ length: MAX_PAGE_ITEMS + 1 }, () => ({ str: '' })),
    )
    expect(empty.partial).toBe(true)
  })
  it('cancels extraction when bounded and releases page resources also on error', async () => {
    const cancel = vi.fn<() => void>()
    const cleanup = vi.fn<() => boolean>(() => true)
    const streamTextContent = () =>
      new ReadableStream({
        start(c) {
          c.enqueue({ items: [{ str: 'x'.repeat(MAX_PAGE_CHARS + 1) }] })
        },
        cancel,
      })
    expect((await readPage({ streamTextContent, cleanup })).partial).toBe(true)
    expect(cancel).toHaveBeenCalledOnce()
    await expect(
      readPage({
        cleanup,
        streamTextContent: () =>
          new ReadableStream({
            start(c) {
              c.error(new Error('broken'))
            },
          }),
      }),
    ).rejects.toThrow('broken')
    expect(cleanup).toHaveBeenCalledTimes(2)
  })
  it('shares in-flight reads, evicts cold pages and retries failures', async () => {
    const fetch = vi.fn<(index: number) => Promise<{ text: string; partial: boolean }>>(
      async (n) => ({ text: String(n), partial: false }),
    )
    const read = pageCache(fetch, 2)
    await Promise.all([read(1), read(1), read(2)])
    await read(1)
    await read(3)
    await read(2)
    expect(fetch.mock.calls.flat()).toEqual([1, 2, 3, 2])
    fetch.mockRejectedValueOnce(new Error('bad'))
    await expect(read(4)).rejects.toThrow('bad')
    expect((await read(4)).text).toBe('4')
  })
  it('copies a literal block quote and a page link without injecting markup', () => {
    const id = '019a0000-0000-7000-8000-000000000001'
    const citation = '[PDF · 3](devot://file/' + id + '#page=3)'
    expect(quotePage(id, 3, '  a *word*\r\n\n[link](url) <tag>  ')).toBe(
      '> a \\*word\\*\n>\n> \\[link\\]\\(url\\) \\<tag\\>\n\n' + citation,
    )
    expect(quotePage(id, 3, '1. List')).toBe('> 1\\. List\n\n' + citation)
    expect(quotePage(id, 3, '   ')).toBe(citation)
  })
})

describe('find a match in reading order', () => {
  const search = (words: string[], start: number, index: number | null, step: 1 | -1) => {
    return findMatch(
      async (n) => ({ text: words[n - 1]!, partial: false }),
      words.length,
      'one',
      start,
      index,
      step,
      new AbortController().signal,
    )
  }
  it('visits all occurrences, advances through blank pages and wraps both ways', async () => {
    const pages = ['ONE one', '', 'something', 'one']
    expect(await search(pages, 1, null, 1)).toMatchObject({ page: 1, index: 0 })
    expect(await search(pages, 1, 0, 1)).toMatchObject({ page: 1, index: 1 })
    expect(await search(pages, 1, 1, 1)).toMatchObject({ page: 4, index: 0 })
    expect(await search(pages, 4, 0, 1)).toMatchObject({ page: 1, index: 0 })
    expect(await search(pages, 1, 0, -1)).toMatchObject({ page: 4, index: 0 })
    expect(await search(pages, 4, 0, -1)).toMatchObject({ page: 1, index: 1 })
    expect(await search(['one one'], 1, 0, -1)).toMatchObject({ page: 1, index: 1 })
    expect(await search(['absent'], 1, null, 1)).toEqual({ partial: false })
  })
  it('skips unreadable pages and reports incomplete searches', async () => {
    const read = async (n: number) => {
      if (n === 2) throw new Error('broken')
      return { text: n === 3 ? 'yes' : '', partial: false }
    }
    const signal = new AbortController().signal
    expect(await findMatch(read, 3, 'yes', 1, null, 1, signal)).toMatchObject({
      page: 3,
      index: 0,
      partial: true,
    })
    expect(await findMatch(read, 3, 'no', 1, null, 1, signal)).toEqual({ partial: true })
  })
  it('does not enqueue more work or commit a stale result after cancellation', async () => {
    const controller = new AbortController()
    const read = vi.fn<(n: number) => Promise<{ text: string; partial: boolean }>>(async () => {
      controller.abort()
      return { text: 'yes', partial: false }
    })
    expect(await findMatch(read, 100, 'yes', 1, null, 1, controller.signal)).toBeUndefined()
    expect(read).toHaveBeenCalledOnce()
  })
})

it('only searches explicitly scanned pages and keeps the recognized text bounded', async () => {
  const recognize = vi.fn<(n: number) => Promise<string>>(async (n) =>
    n === 2 ? '  Sample   \r\n Field ' : '\u{1f30d}'.repeat(20001),
  )
  const { read, scan } = pageReader(async () => ({ text: '', partial: false }), recognize)
  const find = () => findMatch(read, 3, 'sample field', 1, null, 1, new AbortController().signal)
  await find()
  expect(recognize).not.toHaveBeenCalled()
  expect(await scan(2)).toEqual({ text: 'Sample\nField', partial: false, recognized: true })
  expect(await find()).toMatchObject({ page: 2, index: 0 })
  const long = await scan(3)
  expect([...long.text]).toHaveLength(20000)
  expect(long.partial).toBe(true)
  expect(recognize).toHaveBeenCalledTimes(2)
})
