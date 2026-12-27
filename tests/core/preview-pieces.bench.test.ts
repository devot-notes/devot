import { describe, expect, it } from 'vitest'
import { createPieceRenderer, PIECE_LENGTH, type PreviewOptions } from '../../src/core'
import { createBlockSplitter, shareSplitter } from '../../src/core/preview/blocks'
import { taskProgress } from '../../src/core/extract'
import { createLivePreviewRenderer } from '../../src/core/preview/live'
import { sampleNote } from '../../scripts/bench/fixtures'
import { expectWithinBudget } from '../support/budget'
import { labels } from '../support/preview-html'

// A keystroke in Split view renders the note's pieces again in the core worker. Footnotes and
// reference definitions reach across the whole note, and a note that had them once rendered whole
// on every keystroke (about 340 ms on a 250 KB note); now only the edited piece renders again.
const EDIT_BUDGET_MS = 30
const EDITS = 7

const options: PreviewOptions = { labels, loadedEmbeds: [] }

/** The benchmark sample with a footnote and a reference definition in every section. */
function noteWithDefinitions(bytes: number): string {
  let section = 0
  return sampleNote(bytes)
    .replace(/Paragraph (\d+) goes on/g, 'Paragraph $1[^s$1] goes on, see [section $1],')
    .replace(/\n\n---(?=\n\n)/g, () => {
      section += 1
      return `\n\n[^s${section}]: Footnote ${section} with *emphasis*.\n\n[section ${section}]: https://example.com/s${section}\n\n---`
    })
}

function middleParagraph(note: string): number {
  // Adding definitions changes the words after "goes on". Verify the cursor
  // still lands inside a paragraph near the middle, not at slice(-1).
  const at = note.indexOf('Notes about **bold claims**', note.length / 2)
  expect(at).toBeGreaterThanOrEqual(note.length / 2)
  expect(at).toBeLessThan(note.length * 0.6)
  return at + 'Notes '.length
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!

describe('the live preview of a 250 KB note with footnotes and reference definitions', () => {
  it('renders an edit in the middle within its budget', async (context) => {
    const render = createPieceRenderer()
    const note = noteWithDefinitions(250_000)
    let known = (await render(note, options)).map((piece) => piece.key)
    const at = middleParagraph(note)
    const times: number[] = []
    for (let i = 1; i <= EDITS; i += 1) {
      const edited = `${note.slice(0, at)}${'x'.repeat(i)}${note.slice(at)}`
      const start = performance.now()
      const pieces = await render(edited, options, known)
      times.push(performance.now() - start)
      known = pieces.map((piece) => piece.key)
    }
    expectWithinBudget(context, median(times), EDIT_BUDGET_MS)
  })
})

// The pieces before and after an edit are known: cutting the note, keying its pieces and counting
// its tasks and lines start again only around the edit, and the note is cut once for all of them.
// What is left grows with the count of pieces (on a loaded machine, about 47 ms per edit at 5 MB
// when the cut compared a character at a time and ran twice; about 15 ms now).
const BIG_EDIT_BUDGETS_MS: [number, number][] = [
  [2_000_000, 25],
  [5_000_000, 30],
]

describe.each(BIG_EDIT_BUDGETS_MS)('the live preview of a %d-byte note', (bytes, budget) => {
  it('renders an edit in the middle within its budget', { timeout: 240_000 }, async (context) => {
    const noteSplitter = shareSplitter(createBlockSplitter(PIECE_LENGTH))
    const render = createLivePreviewRenderer({
      renderPieces: createPieceRenderer({ split: noteSplitter() }),
      linkTargets: async () => ({}),
      onTargetsFailed: () => undefined,
      split: noteSplitter(),
    })
    const note = sampleNote(bytes)
    let known = (await render(note, options, [], '')).pieces.map((piece) => piece.key)
    const at = note.indexOf('goes on for a while', note.length / 2)
    // Flat, as a note the page posts arrives.
    const edits = Array.from({ length: EDITS }, (_, i) =>
      JSON.parse(JSON.stringify(`${note.slice(0, at)}${'x'.repeat(i + 1)}${note.slice(at)}`)),
    ) as string[]
    const times: number[] = []
    for (const edited of edits) {
      const start = performance.now()
      const { pieces } = await render(edited, options, known, '')
      times.push(performance.now() - start)
      known = pieces.map((piece) => piece.key)
    }
    expectWithinBudget(context, median(times), budget)
  })
})

it('keeps repeated typing local in a 200 KB live preview with tasks, references and footnotes', async (context) => {
  const split = shareSplitter(createBlockSplitter(PIECE_LENGTH, { localEdits: true }))
  const render = createLivePreviewRenderer({
    renderPieces: createPieceRenderer({ split: split() }),
    linkTargets: async () => ({}),
    onTargetsFailed: () => {},
    split: split(),
  })
  const note = noteWithDefinitions(200_000)
  const first = await render(note, options, [], '')
  const tasks = taskProgress(note)
  expect(tasks.total).toBeGreaterThan(0)
  const footer = first.pieces.at(-1)!
  expect(footer.parts?.length).toBeGreaterThan(0)
  let known = first.pieces.map((piece) => piece.key)
  const at = middleParagraph(note)
  const times: number[] = []
  const changed: number[] = []
  for (let i = 1; i <= 30; i++) {
    const edited = structuredClone([note.slice(0, at) + 'a'.repeat(i) + note.slice(at)])[0]!
    const start = performance.now()
    const { pieces, lines, tasks: current } = await render(edited, options, known, '')
    times.push(performance.now() - start)
    expect(current).toEqual(tasks)
    expect(lines).toBe(first.lines)
    expect(pieces.at(-1)?.key === footer.key).toBe(true)
    const sent = pieces.filter((piece) => piece.nodes)
    expect(sent.length).toBeLessThanOrEqual(3)
    const block = pieces.findLastIndex((piece) => !piece.parts && piece.offset <= at)
    changed.push(pieces[block + 1]!.offset - pieces[block]!.offset)
    known = pieces.map((piece) => piece.key)
  }
  expect(median(changed)).toBeLessThan(PIECE_LENGTH / 2)
  expectWithinBudget(context, median(times), EDIT_BUDGET_MS)
}, 60_000)
