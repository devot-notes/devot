import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { createPieceRenderer } from '../../src/core/preview'
import { sleep } from '../../src/core/sleep'
import { labels } from '../support/preview-html'

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void
const used = async () => {
  // Let a suspended caller give up its arguments before collecting the older document.
  await sleep(0)
  collect()
  collect()
  return process.memoryUsage().heapUsed
}

it('keeps the current preview without pinning a whole note per edited paragraph', async () => {
  const render = createPieceRenderer({ capacity: 0 })
  const options = { labels, loadedEmbeds: [] }
  const paragraph = (i: number) =>
    `## Section ${i}\n\nA paragraph of prose with **emphasis**, a [reference][ref ${i}] and a footnote[^n${i}].\n\n${'More text to read. '.repeat(38)}\n\n[^n${i}]: Detail ${i}.\n\n[ref ${i}]: https://example.com/ref/${i}\n\n`
  let note = Array.from({ length: 500 }, (_, i) => paragraph(i)).join('')
  let known = (await render(note, options)).map((piece) => piece.key)
  const before = await used()
  // Move across the note so all edited pieces are still on screen at the end.
  for (let i = 0; i < 64; i++) {
    const at = note.indexOf('A paragraph', Math.floor((i * note.length) / 64))
    // Flat strings arriving independently, like messages from the page.
    note = structuredClone([note.slice(0, at) + 'B' + note.slice(at + 1)])[0]!
    known = (await render(note, options, known)).map((piece) => piece.key)
  }
  const growth = (await used()) - before
  // Allow the current text, changed pieces and ample runtime bookkeeping. A
  // source slice per cached piece would retain about 64 full note buffers.
  expect(growth).toBeLessThan(note.length * 16)
  expect((await render(note, options, known)).every((piece) => piece.nodes === undefined)).toBe(
    true,
  )
}, 60_000)
