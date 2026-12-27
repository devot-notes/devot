import { describe, expect, it } from 'vitest'
import type { NoteSummary } from '../../../core'
import type { BookNode } from '../../../core/books'
import { commandEntries, libraryEntries, sourceEntries, withTagClause } from './entries'
import { outlineEntries } from './outlineEntries'

const node = (id: string, name: string, children: BookNode[] = [], depth = 0): BookNode => ({
  id,
  name,
  parentId: null,
  depth,
  aiAccess: false,
  icon: null,
  iconColor: null,
  children,
})

const note = (
  id: string,
  title: string,
  updatedAt: number,
  bookId: string | null,
): NoteSummary => ({
  id,
  title,
  createdAt: 0,
  updatedAt,
  bodyVersion: 1,
  bookId,
  status: 'none',
  pinned: false,
  tagIds: [],
})

describe('libraryEntries', () => {
  const projects = { ...node('p', 'Projects', [], 1), icon: 'leaf', iconColor: 'green' as const }
  const tree = [node('w', 'Work', [projects]), node('h', 'Home')]
  const entries = libraryEntries({
    tree,
    tags: [{ id: 't', name: 'urgent' }],
    notes: [
      note('a', 'Old', 1, 'p'),
      note('b', '', 3, null),
      note('c', 'In a deleted notebook', 2, 'gone'),
    ],
    headlines: new Map([
      ['b', 'Groceries'],
      ['z', 'Unused'],
    ]),
  })

  it('lists notebooks in tree order, each with its parent and its icon', () => {
    const none = { icon: null, color: null }
    expect(entries.book).toEqual([
      { kind: 'book', id: 'w', label: 'Work', bookIcon: none },
      {
        kind: 'book',
        id: 'p',
        label: 'Projects',
        detail: 'Work',
        bookIcon: { icon: 'leaf', color: 'green' },
      },
      { kind: 'book', id: 'h', label: 'Home', bookIcon: none },
    ])
  })

  it('lists notes newest first, with their notebook, untitled ones by their first line', () => {
    expect(entries.note).toEqual([
      { kind: 'note', id: 'b', label: 'Groceries' },
      { kind: 'note', id: 'c', label: 'In a deleted notebook' },
      { kind: 'note', id: 'a', label: 'Old', detail: 'Projects' },
    ])
  })

  it('lists tags by name', () => {
    expect(entries.tag).toEqual([{ kind: 'tag', id: 't', label: 'urgent' }])
  })
})

describe('commandEntries', () => {
  it('lists the commands the window can run, with their key, never the palette', () => {
    const run = () => {}
    const list = commandEntries(
      {
        'palette.open': { run },
        'view.focus': { run },
        'note.pin': { run, label: 'note.unpin' },
        'note.copyId': { run },
      },
      (key) => `<${key}>`,
    )
    expect(list).toEqual([
      {
        kind: 'command',
        id: 'note.pin',
        label: '<note.unpin>',
        description: '<palette.group.note>',
        shortcut: 'P',
      },
      {
        kind: 'command',
        id: 'note.copyId',
        label: '<noteMenu.copyId>',
        description: '<palette.group.note>',
      },
      {
        kind: 'command',
        id: 'view.focus',
        label: '<mode.focus>',
        description: '<palette.group.view>',
        shortcut: '\u21e7\u2318D',
      },
    ])
  })
})

describe('outlineEntries', () => {
  const doc = [
    '---',
    '# not a heading',
    '---',
    '# Title',
    '',
    '- [ ] first',
    '## Part',
    '```',
    '# in code',
    '- [ ] in code',
    '```',
    '- [x] done',
    '  - [ ] nested',
    '### Deep ###',
    'text',
    '#NoSpace',
  ].join('\n')

  it('lists headings and tasks in document order, with their levels and lines', () => {
    expect(
      outlineEntries(doc).map((e) => [e.label, e.line, e.level, e.depth, e.done ?? null]),
    ).toEqual([
      ['Title', 4, 1, 0, null],
      ['first', 6, 0, 1, false],
      ['Part', 7, 2, 1, null],
      ['done', 12, 0, 2, true],
      ['nested', 13, 0, 3, false],
      ['Deep', 14, 3, 2, null],
    ])
  })

  it('lists headings alone for an inspector, including nested one-symbol Setext lines', () => {
    const markdown = doc + '\n\n> Quoted\n> = \t\n\n- Nested\n  -  \n\n## More tasks\n- [x] done'
    const headings = outlineEntries(markdown, { headingsOnly: true })
    expect(headings).toEqual(outlineEntries(markdown).filter((entry) => entry.level))
    expect(headings.map((entry) => entry.label)).toEqual([
      'Title',
      'Part',
      'Deep',
      'Quoted',
      'Nested',
      'More tasks',
    ])
  })

  it('skips tasks in large notes without underline headings while preserving line numbers', () => {
    const tasks = '- [ ] read chapter\n'.repeat(10000)
    const headings = outlineEntries(tasks + '# End', { headingsOnly: true })
    expect(headings).toHaveLength(1)
    expect(headings[0]).toMatchObject({ label: 'End', line: 10001 })
  })

  it('drops a closing #-sequence and trailing whitespace, and takes no text-less heading', () => {
    expect(outlineEntries('# A #\n## B ##   \n### C\t#\t\n####\n# ').map((e) => e.label)).toEqual([
      'A',
      'B',
      'C',
    ])
  })

  it('lists Setext headings at their first text line, but not underlines outside paragraphs', () => {
    const markdown = [
      '---',
      'not a heading',
      '===',
      '---',
      'First heading',
      '  ===',
      '',
      'First line',
      'second line',
      '   ---',
      '',
      'Unattached',
      '',
      '---',
      '===',
      '',
      '~~~',
      'Fenced',
      '===',
      '~~~',
      '',
      '    Indented',
      '    ---',
      '',
      '# Final',
    ].join('\n')
    expect(outlineEntries(markdown).map((e) => [e.label, e.line, e.level])).toEqual([
      ['First heading', 5, 1],
      ['First line second line', 8, 2],
      ['Final', 25, 1],
    ])
  })

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ])('lists Setext headings after metadata closed with ... (%s)', (_name, newline) => {
    const markdown = ['---', 'title: Metadata', '...', 'First line', 'second line', '---'].join(
      newline,
    )
    expect(outlineEntries(markdown).map((e) => [e.label, e.line, e.level])).toEqual([
      ['First line second line', 4, 2],
    ])
  })

  it('does not treat a leading thematic break in the body as a second metadata opener', () => {
    const markdown = '---\ntitle: Metadata\n---\n---\n\nActual heading\n---'
    expect(outlineEntries(markdown).map((e) => [e.label, e.line, e.level])).toEqual([
      ['Actual heading', 6, 2],
    ])
  })

  it.each(['---', '...'])('does not scan metadata closed with %s for Setext headings', (closer) => {
    const metadata = `---\r\ntitle: Metadata\r\n===\r\n${closer}\r\n`
    expect(outlineEntries(metadata)).toEqual([])
    expect(outlineEntries(`${metadata}# Actual heading`).map((e) => [e.label, e.line])).toEqual([
      ['Actual heading', 5],
    ])
  })

  it.each([
    ['a single-column table', '| a |\n| - |\n| b |\n---'],
    ['a single-column table without a pipe in its header', 'a\n| - |\n| b |\n---'],
    ['a single-column table without any pipes', 'a\n:---:\nb\n---'],
    ['display math', '$$\nx = 1\n---\n$$'],
    ['display math interrupting a paragraph', 'Paragraph\n$$$math\nx = 1\n---\n$$$'],
    ['display math in a quote', '> $$\n> x = 1\n> ---\n> $$'],
  ])('does not mistake %s for a Setext heading', (_kind, block) => {
    expect(outlineEntries(`${block}\n\nActual heading\n---`).map((e) => e.label)).toEqual([
      'Actual heading',
    ])
  })

  it('keeps Setext headings after an unclosed math block in a quote', () => {
    const markdown = '> $$\n> x = 1\n> ---\nActual heading\n---'
    expect(outlineEntries(markdown).map((e) => [e.label, e.line, e.level])).toEqual([
      ['Actual heading', 4, 2],
    ])
  })

  it('keeps Setext headings whose text contains a pipe but is not a table', () => {
    expect(outlineEntries('A | B\nsecond line\n---').map((e) => e.label)).toEqual([
      'A | B second line',
    ])
  })

  it('keeps an indented delimiter-looking line as part of a Setext paragraph', () => {
    expect(outlineEntries('| Header |\n    | - |\n---').map((e) => [e.label, e.line])).toEqual([
      ['| Header | | - |', 1],
    ])
  })

  it('finds multiline Setext headings in a quote and a list at the first text line', () => {
    const markdown = '> First\nlazy continuation\n> ===\n\n- Second\n  continued\n  ---'
    expect(outlineEntries(markdown).map((e) => [e.label, e.line, e.level])).toEqual([
      ['First lazy continuation', 1, 1],
      ['Second continued', 5, 2],
    ])
  })

  it('finds Setext headings inside footnotes but not across the footnote boundary', () => {
    const markdown = [
      'Before',
      '[^a]: First footnote',
      '    ===',
      '',
      '[^b]:',
      '    Second footnote',
      '    ---',
      '',
      '[^c]: Paragraph',
      'lazy continuation',
      '---',
      '',
      '[^d]:',
      'Outside',
      '---',
    ].join('\n')
    expect(outlineEntries(markdown).map((e) => [e.label, e.line, e.level])).toEqual([
      ['First footnote', 2, 1],
      ['Second footnote', 6, 2],
      ['Outside', 14, 2],
    ])
  })

  it('is empty for a note without headings or tasks', () => {
    expect(outlineEntries('just text\n\nmore')).toEqual([])
  })
})

describe('withTagClause', () => {
  const id = '0190a000-0000-7000-8000-000000000001'
  const tag = (name: string) => ({ id, name })

  it('adds a tag clause once, quoting names with spaces', () => {
    expect(withTagClause('', tag('urgent'))).toBe('tag:urgent ')
    expect(withTagClause('milk', tag('deep focus'))).toBe('milk tag:"deep focus" ')
    expect(withTagClause('tag:urgent ', tag('urgent'))).toBe('tag:urgent ')
    expect(withTagClause('milk tag:"deep focus" ', tag('deep focus'))).toBe(
      'milk tag:"deep focus" ',
    )
  })

  it('names the tag itself when its name has quotes', () => {
    expect(withTagClause('', tag('Q&A "draft"'))).toBe(`tag:'Q&A "draft"' `)
    expect(withTagClause('', tag("'quoted'"))).toBe(`tag:"'quoted'" `)
    expect(withTagClause('milk', tag(`Clients' "urgent"`))).toBe(`milk tagId:${id} `)
  })
})
it('shows the saved search source only when available and distinguishes duplicate names', () => {
  expect(sourceEntries((key) => key, false).map((x) => x.id)).not.toContain('saved')
  expect(sourceEntries((key) => key, true)).toContainEqual(
    expect.objectContaining({ id: 'saved', shortcut: '?' }),
  )
  const { saved } = libraryEntries({
    tags: [],
    tree: [],
    notes: [],
    headlines: new Map(),
    savedSearches: [
      { id: 'a', name: 'Review', query: 'status:active' },
      { id: 'b', name: 'Review', query: 'status:completed' },
    ],
  })
  expect(saved.map((e) => [e.id, e.label, e.detail])).toEqual([
    ['a', 'Review', 'status:active'],
    ['b', 'Review', 'status:completed'],
  ])
})
