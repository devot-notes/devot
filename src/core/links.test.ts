import { describe, expect, it } from 'vitest'
import linkCases from '../../tests/support/link-index.json'
import { linkContext, linkLine, noteIdOf, noteLink, noteLinks, noteUri } from './links'

const A = '0192a6f0-0000-7000-8000-00000000000a'
const B = '0192a6f0-0000-7000-8000-00000000000b'

describe('noteLinks', () => {
  it('agrees with native repair on stored Markdown', () => {
    for (const [body, ids] of linkCases as [string, string[]][])
      expect(noteLinks(body)).toEqual(ids)
  })

  it('finds every note a body links to, once each, sorted', () => {
    const body = `See [b](devot://note/${B}) and [a](devot://note/${A}).\n\n<devot://note/${B}>`
    expect(noteLinks(body)).toEqual([A, B])
  })

  it('ignores attachments, other schemes and malformed IDs', () => {
    expect(
      noteLinks(
        [
          `![](devot://file/${A})`,
          `https://example.com/devot://note/x`,
          `devot://note/${A.toUpperCase()}`,
          `devot://note/0192a6f0-0000-4000-8000-00000000000a`,
          `devot://note/${A.slice(0, 30)}`,
        ].join('\n'),
      ),
    ).toEqual([])
  })

  it('returns nothing for an empty body', () => {
    expect(noteLinks('')).toEqual([])
  })
})

describe('noteLink', () => {
  it('writes a standard Markdown link to the note', () => {
    expect(noteLink('Groceries', A)).toBe(`[Groceries](devot://note/${A})`)
  })

  it('escapes brackets and backslashes in the title', () => {
    expect(noteLink('a [b] c\\d', A)).toBe(`[a \\[b\\] c\\\\d](devot://note/${A})`)
  })

  it('escapes only the punctuation that would read as formatting', () => {
    const text = (title: string) => noteLink(title, A).slice(1, -`](${noteUri(A)})`.length)
    expect(text('snake_case_name')).toBe('snake_case_name')
    expect(text('_under_ *star* a|b ~x~ `c` <b>')).toBe(
      '\\_under\\_ \\*star\\* a\\|b \\~x\\~ \\`c\\` \\<b>',
    )
    expect(text('Q&A! Fish & chips')).toBe('Q&A! Fish & chips')
    expect(text('R&amp;D &#35; &copy;')).toBe('R\\&amp;D \\&#35; \\&copy;')
  })

  it('keeps the link on one line', () => {
    expect(noteLink('two\nlines', A)).toBe(`[two lines](devot://note/${A})`)
  })
})

describe('noteUri', () => {
  it('is the devot://note/<id> URI that links resolve by', () => {
    expect(noteUri(A)).toBe(`devot://note/${A}`)
    expect(noteIdOf(noteUri(A))).toBe(A)
    expect(noteIdOf('devot://note/------------------------------------')).toBeUndefined()
    expect(noteIdOf(`devot://note/${A.toUpperCase()}`)).toBeUndefined()
  })

  it('is the target of the note link and is found by the link index', () => {
    expect(noteLink('Groceries', A)).toBe(`[Groceries](${noteUri(A)})`)
    expect(noteLinks(noteUri(A))).toEqual([A])
    expect(noteLinks(noteLink('a [b]', B))).toEqual([B])
  })
})

describe('source of a note link', () => {
  it('finds a real target past a similar ID and verifies it against the current editor', () => {
    const body =
      '🙌 ' + noteUri(B) + '0\n\nSee ' + noteLink('Beta', B) + ' for details.\nOther line'
    const result = linkContext(body, B)!
    expect(result.at).toBe(body.lastIndexOf(noteUri(B)))
    expect(result.before).toBe('See ')
    expect(result.label).toBe('Beta')
    expect(result.after).toBe(' for details.')
    expect(linkLine(body, result.at, B)).toBe(3)
    expect(linkLine(body, result.at, A)).toBeUndefined()
    expect(linkLine(body, 3, B)).toBeUndefined()
    expect(linkLine('moved ' + body, result.at, B)).toBeUndefined()
    expect(linkContext(body, A)).toBeNull()
  })
  it('keeps the original link label without leaking adjacent note URLs or partial IDs', () => {
    const body =
      (noteLink('Context', A) + ' ').repeat(5) +
      noteLink('Source [1]', B) +
      ' ' +
      noteLink('Next', A).repeat(5)
    const hit = linkContext(body, B)!
    expect(hit.label).toBe('Source [1]')
    expect(hit.before).toContain('Context')
    expect(hit.after).toContain('Next')
    expect(hit.after).not.toContain('](…')
    expect(hit.before + hit.after).not.toMatch(/devot|0192|0000/)
  })
  it('keeps a small readable excerpt inside a long single line including astral characters', () => {
    const padding = 'x' + '🙌'.repeat(5000)
    const hit = linkContext(padding + noteUri(B) + padding, B)!
    expect(hit.before.startsWith('…')).toBe(true)
    expect(hit.after.endsWith('…')).toBe(true)
    expect(hit.before.length + hit.after.length).toBeLessThan(300)
    expect(encodeURIComponent(hit.before + hit.after)).toBeTruthy()
  })
})
