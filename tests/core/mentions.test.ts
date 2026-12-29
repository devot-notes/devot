import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { BODY, createTemplateService, findMention, mentionExcerpt, noteLink } from '../../src/core'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

// Built from code points so the file holds no CJK characters.
const HAN = String.fromCodePoint(0x5b66, 0x4e60, 0x6cd5)
const HAN_AROUND = `${String.fromCodePoint(0x6211)}${HAN}${String.fromCodePoint(0x4e86)}`

const at = (body: string, title: string) => {
  const found = findMention(body, title)
  return found ? body.slice(found.from, found.to) : null
}

describe('findMention', () => {
  it('finds the title as whole words in any case, across a line break', () => {
    expect(at('We met at the Weekly plan meeting', 'weekly plan')).toBe('Weekly plan')
    expect(at('the weekly\nplan', 'Weekly plan')).toBe('weekly\nplan')
    expect(at('Biweekly planning', 'Weekly plan')).toBeNull()
    expect(at('cats and a cat', 'cat')).toBe('cat')
  })

  it('finds a title in a script that runs words together anywhere in the text', () => {
    expect(at(HAN_AROUND, HAN)).toBe(HAN)
  })

  it('never counts front matter, code, links, images, HTML or URLs', () => {
    const body = [
      '---',
      'title: Garden',
      '---',
      '`Garden` and [Garden](https://example.com) and ![Garden](devot://file/x)',
      '<span title="Garden">x</span> https://example.com/Garden <!-- Garden -->',
      '```',
      'Garden',
      '```',
      '[Garden]: https://example.com',
    ].join('\n')
    expect(findMention(body, 'Garden')).toBeNull()
    expect(at(`${body}\n\nThe Garden grows`, 'Garden')).toBe('Garden')
  })

  it('looks for no title too short for the search index', () => {
    expect(findMention('an ox', 'ox')).toBeNull()
    expect(findMention('anything', '   ')).toBeNull()
  })

  it('keeps an excerpt to the line around the mention', () => {
    const body = `first line\n${'x '.repeat(100)}Garden${' y'.repeat(100)}\nlast`
    const excerpt = mentionExcerpt(body, findMention(body, 'Garden')!)
    expect(excerpt).toContain('Garden')
    expect(excerpt).not.toContain('first line')
    expect(excerpt.length).toBeLessThanOrEqual(122)
  })
})

function setup() {
  const storage = tempSqliteAdapter('devot-mentions-')
  const { clock, newId, notes, books, tags } = coreServices(storage)
  const templates = createTemplateService({ storage, notes, books, tags, clock, newId })
  return { notes, templates, storage }
}

async function write(notes: ReturnType<typeof setup>['notes'], id: string, text: string) {
  const opened = await notes.open(id)
  const doc = new Y.Doc()
  Y.applyUpdate(doc, opened.state)
  const before = Y.encodeStateVector(doc)
  doc.getText(BODY).insert(0, text)
  await notes.applyUpdate(id, Y.encodeStateAsUpdate(doc, before))
  await notes.flush()
}

const bodyOf = async (notes: ReturnType<typeof setup>['notes'], id: string) => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, (await notes.open(id)).state)
  return doc.getText(BODY).toString()
}

describe('unlinked mentions of a note', () => {
  it('lists the live notes naming its title as text, never itself, a linking note, the Trash or Templates', async () => {
    const { notes, templates } = setup()
    const target = await notes.create('Garden plan')
    const naming = await notes.create('Naming')
    const linking = await notes.create('Linking')
    const trashed = await notes.create('Trashed')
    const inCode = await notes.create('In code')
    await write(notes, target, 'The Garden plan itself')
    await write(notes, naming, 'Spring:\nwe follow the garden plan this year')
    await write(notes, linking, `the Garden plan, see ${noteLink('Garden plan', target)}`)
    await write(notes, trashed, 'Garden plan')
    await write(notes, inCode, '`Garden plan`')
    await notes.trash(trashed)
    const template = await templates.create('Template')
    await write(notes, template, 'Garden plan')

    const found = await notes.mentions(target)
    expect(found.map((n) => n.id)).toEqual([naming])
    expect(found[0]?.excerpt).toBe('we follow the garden plan this year')
  })

  it('links the first mention in place, keeping its text, and then lists it no more', async () => {
    const { notes } = setup()
    const target = await notes.create('Garden plan')
    const naming = await notes.create('Naming')
    await write(notes, naming, '`Garden plan` then the garden plan, and Garden plan')

    await notes.linkMention(naming, target)
    await notes.flush()
    expect(await bodyOf(notes, naming)).toBe(
      `\`Garden plan\` then the ${noteLink('garden plan', target)}, and Garden plan`,
    )
    expect(await notes.mentions(target)).toEqual([])
    await expect(notes.linkMention(naming, target)).rejects.toThrow('E_MENTION_NOT_FOUND')
  })
})

async function mentioned() {
  const core = setup()
  const target = await core.notes.create('Garden plan')
  const naming = await core.notes.create('Naming')
  const text = 'See `Garden plan`, then the garden PLAN twice. Garden plan.'
  await write(core.notes, naming, text)
  const [row] = await core.notes.mentions(target)
  return { ...core, target, naming, text, row: row! }
}
it('marks the exact match and restores the original spelling without rolling back a whole note', async () => {
  const { notes, target, naming, text, row } = await mentioned()
  expect(row.check).toEqual({
    targetId: target,
    bodyVersion: row.bodyVersion,
    at: text.indexOf('garden PLAN'),
    title: 'Garden plan',
  })
  expect(row.excerpt.slice(row.highlight.from, row.highlight.to)).toBe('garden PLAN')
  const update = await notes.linkMention(naming, target, row.check)
  expect(update.byteLength).toBeGreaterThan(0)
  expect((await notes.backlinks(target)).map((n) => n.id)).toEqual([naming])
  await notes.undoMention(naming, target, row.bodyVersion)
  expect(await bodyOf(notes, naming)).toBe(text)
  expect(await notes.backlinks(target)).toHaveLength(0)
  await expect(notes.undoMention(naming, target, row.bodyVersion)).rejects.toThrow(
    'E_MENTION_CHANGED',
  )
})
it('ignores an obsolete suggestion after an edit, even with the same title still present', async () => {
  const { notes, target, naming, text, row } = await mentioned()
  await write(notes, naming, 'More. ')
  await expect(notes.linkMention(naming, target, row.check)).rejects.toThrow('E_MENTION_CHANGED')
  expect(await bodyOf(notes, naming)).toBe('More. ' + text)
  const [fresh] = await notes.mentions(target)
  await notes.setTitle(target, 'Garden')
  await expect(notes.linkMention(naming, target, fresh!.check)).rejects.toThrow('E_MENTION_CHANGED')
})
it('leaves a newer edit intact when undoing a mention', async () => {
  const { notes, target, naming, row } = await mentioned()
  await notes.linkMention(naming, target, row.check)
  await write(notes, naming, 'Other edits. ')
  const expected = await bodyOf(notes, naming)
  await expect(notes.undoMention(naming, target, row.bodyVersion)).rejects.toThrow(
    'E_MENTION_CHANGED',
  )
  expect(await bodyOf(notes, naming)).toBe(expected)
})
it('does not publish or retry an edit rejected by the storage version check', async () => {
  const { storage, notes, target, naming, row, text } = await mentioned()
  const put = vi.spyOn(storage, 'putNote').mockRejectedValueOnce(new Error('E_NOTE_BODY_STALE'))
  try {
    await expect(notes.linkMention(naming, target, row.check)).rejects.toThrow('E_NOTE_BODY_STALE')
    await notes.flush()
    expect(put).toHaveBeenCalledOnce()
    expect(await bodyOf(notes, naming)).toBe(text)
    expect(await notes.backlinks(target)).toHaveLength(0)
  } finally {
    put.mockRestore()
  }
})
it('does not undo another link or accept a stale undo after a fresh attempt', async () => {
  const { notes, target, naming, row } = await mentioned()
  await notes.linkMention(naming, target, row.check)
  await expect(notes.undoMention(naming, naming, row.bodyVersion)).rejects.toThrow(
    'E_MENTION_CHANGED',
  )
  await notes.undoMention(naming, target, row.bodyVersion)
  const [fresh] = await notes.mentions(target)
  await notes.linkMention(naming, target, fresh!.check)
  await expect(notes.undoMention(naming, target, row.bodyVersion)).rejects.toThrow(
    'E_MENTION_CHANGED',
  )
  expect(await notes.backlinks(target)).toHaveLength(1)
})

it('preserves local typing during the storage operation and saves it separately', async () => {
  const { storage, notes, target, naming, row, text } = await mentioned()
  const original = storage.putNote.bind(storage)
  const put = vi.spyOn(storage, 'putNote').mockImplementationOnce(async (record) => {
    await notes.setBody(naming, 'Introduction. ' + text)
    await original(record)
  })
  try {
    await notes.linkMention(naming, target, row.check)
    await notes.flush()
    const merged = 'Introduction. ' + text.replace('garden PLAN', noteLink('garden PLAN', target))
    expect(await bodyOf(notes, naming)).toBe(merged)
    expect((await storage.getNote(naming))?.bodyMd).toBe(merged)
    await expect(notes.undoMention(naming, target, row.bodyVersion)).rejects.toThrow(
      'E_MENTION_CHANGED',
    )
  } finally {
    put.mockRestore()
  }
})

it('leaves another window’s write in place when a storage race prevents undo', async () => {
  const { storage, notes, target, naming, row } = await mentioned()
  await notes.linkMention(naming, target, row.check)
  const other = coreServices(storage).notes
  const otherText = 'Replaced in a second window'
  const original = storage.putNote.bind(storage)
  const put = vi.spyOn(storage, 'putNote').mockImplementationOnce(async (record) => {
    await other.setBody(naming, otherText)
    await other.flush()
    await original(record)
  })
  try {
    await expect(notes.undoMention(naming, target, row.bodyVersion)).rejects.toThrow(
      'E_NOTE_BODY_STALE',
    )
    await notes.mergeStored()
    await notes.flush()
    expect(await bodyOf(notes, naming)).toBe(otherText)
    expect((await storage.getNote(naming))?.bodyMd).toBe(otherText)
  } finally {
    put.mockRestore()
  }
})

it('stops fetching source bodies after the first page of actionable mentions', async () => {
  const { storage, notes, target, row } = await mentioned()
  const hits = Array.from({ length: 200 }, (_, i) => ({ ...row, id: 'source-' + i }))
  const search = vi.spyOn(storage, 'searchNotes').mockResolvedValue(hits)
  const read = vi
    .spyOn(storage, 'getBodies')
    .mockImplementation(async (ids) =>
      ids.map((id) => ({ id, title: id, bodyMd: 'the Garden plan' })),
    )
  try {
    const matches = await notes.mentions(target)
    expect(matches.map((n) => n.id)).toEqual(hits.slice(0, 50).map((n) => n.id))
    expect(read.mock.calls.flatMap(([ids]) => ids)).toHaveLength(50)
  } finally {
    search.mockRestore()
    read.mockRestore()
  }
})

it('never splits a surrogate pair at either end of a long mention excerpt', () => {
  const text = '🦢'.repeat(30) + ' Garden ' + '🦢'.repeat(70)
  const excerpt = mentionExcerpt(text, findMention(text, 'Garden')!)
  expect(excerpt).toContain('Garden')
  expect(excerpt).not.toMatch(/[\uD800-\uDFFF]/u)
})

it('uses a titleless target’s visible headline and checks it again before editing', async () => {
  const { notes } = setup()
  const target = await notes.create('')
  const source = await notes.create('Weather')
  await write(notes, target, '# Wetland project\nRecords')
  await write(notes, source, 'A wetland project record')
  const [row] = await notes.mentions(target)
  expect(row?.check.title).toBe('Wetland project')
  await notes.setBody(target, 'Changed heading')
  await expect(notes.linkMention(source, target, row!.check)).rejects.toThrow('E_MENTION_CHANGED')
  await notes.setBody(target, '# Wetland project\nUpdated records')
  await notes.flush()
  await notes.linkMention(source, target, row!.check)
  expect(await bodyOf(notes, source)).toBe('A ' + noteLink('wetland project', target) + ' record')
})

it('never inserts Markdown links into a full HTML document', async () => {
  const { notes } = setup()
  const target = await notes.create('Garden plan')
  const page = await notes.create('HTML')
  const html = '<!doctype html><html><body>Garden plan</body></html>'
  await write(notes, page, html)
  expect(await notes.mentions(target)).toHaveLength(0)
  await expect(notes.linkMention(page, target)).rejects.toThrow('E_MENTION_NOT_FOUND')
  expect(await bodyOf(notes, page)).toBe(html)
})
