import { describe, expect, it } from 'vitest'
import { noteReadingWidth } from './readingWidth'
import { withNoteReadingWidth } from './readingWidthWrite'

describe('noteReadingWidth', () => {
  it('returns undefined when there is no front matter or no width property', () => {
    expect(noteReadingWidth('# Hello\nBody')).toBeUndefined()
    expect(noteReadingWidth('---\ntitle: Hello\n---\nBody')).toBeUndefined()
  })

  it('reads moderate, wide, and full from width, reading-width, or readingWidth', () => {
    expect(noteReadingWidth('---\nwidth: moderate\n---\nBody')).toBe('moderate')
    expect(noteReadingWidth('---\nwidth: wide\n---\nBody')).toBe('wide')
    expect(noteReadingWidth('---\nwidth: full\n---\nBody')).toBe('full')
    expect(noteReadingWidth('---\nreading-width: wide\n---\nBody')).toBe('wide')
    expect(noteReadingWidth('---\nreadingWidth: FULL\n---\nBody')).toBe('full')
    expect(noteReadingWidth('---\nwidth: "wide" # comment\n---\nBody')).toBe('wide')
  })

  it('ignores unknown values and lets the last matching key win', () => {
    expect(noteReadingWidth('---\nwidth: narrow\n---\nBody')).toBeUndefined()
    expect(noteReadingWidth('---\nwidth: full\nwidth: moderate\n---\nBody')).toBe('moderate')
  })
})

describe('withNoteReadingWidth', () => {
  it('adds front matter when none exists', () => {
    expect(withNoteReadingWidth('# Hello\n', 'full')).toBe('---\nwidth: full\n---\n# Hello\n')
    expect(withNoteReadingWidth('# Hello\n', null)).toBe('# Hello\n')
  })

  it('updates or appends width inside existing front matter', () => {
    expect(withNoteReadingWidth('---\ntags: [a]\n---\nBody', 'wide')).toBe(
      '---\ntags: [a]\nwidth: wide\n---\nBody',
    )
    expect(withNoteReadingWidth('---\ntags: [a]\nwidth: full\n---\nBody', 'moderate')).toBe(
      '---\ntags: [a]\nwidth: moderate\n---\nBody',
    )
    expect(withNoteReadingWidth('---\nreading-width: full\n---\nBody', 'wide')).toBe(
      '---\nwidth: wide\n---\nBody',
    )
  })

  it('removes width and drops empty front matter', () => {
    expect(withNoteReadingWidth('---\ntags: [a]\nwidth: full\n---\nBody', null)).toBe(
      '---\ntags: [a]\n---\nBody',
    )
    expect(withNoteReadingWidth('---\nwidth: full\n---\nBody', null)).toBe('Body')
  })

  it('reads and updates YAML flow maps without corrupting properties', () => {
    expect(noteReadingWidth('---\n{ title: foo, width: wide }\n---\nBody')).toBe('wide')
    const added = withNoteReadingWidth('---\n{ title: foo }\n---\nBody', 'wide')
    expect(noteReadingWidth(added)).toBe('wide')
    expect(added).toContain('title: foo')
    const removed = withNoteReadingWidth('---\n{ title: foo, width: full }\n---\nBody', null)
    expect(noteReadingWidth(removed)).toBeUndefined()
    expect(removed).toContain('title: foo')
    expect(withNoteReadingWidth('---\n{ width: full }\n---\nBody', null)).toBe('Body')
    // Non-map or invalid YAML is left untouched rather than corrupted.
    const invalid = '---\n- just-a-list\n---\nBody'
    expect(withNoteReadingWidth(invalid, 'wide')).toBe(invalid)
  })

  it.each([
    'width: |\n  archived',
    'width:\n  default: wide',
    'width: &shared wide\nother: *shared',
    'width: 900',
    'width: full\nreading-width: moderate',
    'width: wide\nwidth: full',
    '  owner: Sam\n  color: blue',
    '{ width: { default: wide }, title: My note }',
    '"width": full',
    'width: [moderate, wide]',
  ])('does not overwrite unrelated, ambiguous or structured values: %s', (yaml) => {
    const body = '---\n' + yaml + '\n---\n# Heading'
    expect(withNoteReadingWidth(body, 'wide')).toBe(body)
    expect(withNoteReadingWidth(body, null)).toBe(body)
  })

  it('preserves block comments, quotes, line endings and the closing fence on update and reset', () => {
    const body = '---\r\nowner: Sam\r\nreading-width: "wide"  # preferred\r\n...\r\nBody'
    expect(withNoteReadingWidth(body, 'full')).toBe(
      '---\r\nowner: Sam\r\nwidth: "full"  # preferred\r\n...\r\nBody',
    )
    expect(withNoteReadingWidth(body, null)).toBe('---\r\nowner: Sam\r\n# preferred\r\n...\r\nBody')
  })

  it('leaves unclosed front matter and HTML alone', () => {
    for (const body of ['---\nowner: Sam', '<!doctype html>\n<html></html>'])
      expect(withNoteReadingWidth(body, 'full')).toBe(body)
  })

  it('handles comments before flow maps, comment-only front matter, and keeps comments on flow-map reset', () => {
    const commentedFlow = '---\n# note header\n{ width: wide }\n---\nBody'
    expect(noteReadingWidth(commentedFlow)).toBe('wide')
    const resetFlow = withNoteReadingWidth(commentedFlow, null)
    expect(noteReadingWidth(resetFlow)).toBeUndefined()
    expect(resetFlow).toContain('# note header')
    expect(resetFlow).toContain('Body')

    const commentOnly = '---\n# just a comment\n---\nBody'
    expect(withNoteReadingWidth(commentOnly, 'full')).toBe(
      '---\n# just a comment\nwidth: full\n---\nBody',
    )

    // Bare keys, trailing comments, quoted '#' in flow maps, large integers, and multi-word/tagged maps.
    expect(noteReadingWidth('---\n{ draft, width: full }\n---\nBody')).toBe('full')
    expect(noteReadingWidth('---\n{ width: wide } # layout\n---\nBody')).toBe('wide')
    expect(noteReadingWidth('---\n{ title: "Plan #1", width: full }\n---\nBody')).toBe('full')
    expect(withNoteReadingWidth('---\n{ id: 9007199254740993 }\n---\nBody', 'wide')).toContain(
      '9007199254740993',
    )
    expect(withNoteReadingWidth('---\nProject name: Devot\n---\nBody', 'wide')).toBe(
      '---\nProject name: Devot\nwidth: wide\n---\nBody',
    )
  })
})
