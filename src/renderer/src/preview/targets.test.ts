// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import type { ShownPiece } from './dom'
import { previewTargets, updateWideTables } from './targets'

function piece(html: string): ShownPiece {
  const holder = document.createElement('div')
  holder.innerHTML = html
  return { key: 'test', line: 1, offset: 0, nodes: Array.from(holder.childNodes), marked: [] }
}

it('visits only changed pieces, including a piece just built and a reused root', () => {
  const kept = piece(
    '<section><table></table><b data-remote-image-host="test.invalid"></b><div data-devot-island="math"></div></section>',
  )
  const later = piece('')
  const root = kept.nodes[0] as HTMLElement
  const first = previewTargets([kept, later])
  expect(first.islands).toEqual([root.lastElementChild])
  expect(first.hosts).toEqual(['test.invalid'])
  expect(first.tables).toHaveLength(0)
  const scan = vi.spyOn(root, 'querySelectorAll')
  later.nodes = piece(
    '<div data-devot-island="math"></div><table></table><a data-remote-image-host="test.invalid"></a>',
  ).nodes
  const next = previewTargets([later, kept])
  expect(next.islands).toEqual([later.nodes[0], root.lastElementChild])
  expect(next.tables).toHaveLength(1)
  expect(next.hosts).toEqual(first.hosts)
  expect(scan).not.toHaveBeenCalled()
  root.replaceChildren()
  kept.nodes = [root]
  expect(previewTargets([kept]).islands).toEqual([])
  expect(previewTargets([kept]).hosts).toEqual([])
})

it('remeasures the same table after an equal length edit, and clears wide mode when disabled', () => {
  const body = document.createElement('article')
  body.dataset['readingWidth'] = 'wide'
  body.style.setProperty('--note-reading-width', '600px')
  const p = piece('<table><tbody><tr><td>iii</td></tr></tbody></table>')
  const table = p.nodes[0] as HTMLTableElement
  body.append(table)
  document.body.append(body)
  const width = vi.fn<() => number>(() => (table.textContent === 'iii' ? 500 : 700))
  Object.defineProperty(table, 'scrollWidth', { get: width })
  const sync = () => updateWideTables(body, previewTargets([p]).tables)
  try {
    sync()
    sync()
    expect(width).toHaveBeenCalledOnce()
    expect(table.dataset['wideTable']).toBeUndefined()
    table.querySelector('td')!.textContent = 'WWW'
    p.nodes = [table]
    sync()
    expect(table.dataset['wideTable']).toBe('true')
    delete body.dataset['readingWidth']
    sync()
    expect(table.dataset['wideTable']).toBeUndefined()
  } finally {
    body.remove()
  }
})

it('offers a width control only if the table overflows and the pane has space', () => {
  const body = document.createElement('article')
  body.dataset['readingWidth'] = 'moderate'
  body.style.setProperty('--note-reading-width', '760px')
  const p = piece('<table><thead><tr><th>Column</th></tr></thead></table>')
  const table = p.nodes[0] as HTMLTableElement
  body.append(table)
  document.body.append(body)
  let room = 1200
  Object.defineProperty(body, 'clientWidth', { get: () => room })
  Object.defineProperty(table, 'scrollWidth', { get: () => 990 })
  const sync = () => updateWideTables(body, previewTargets([p]).tables)
  try {
    expect(sync()).toEqual([table.querySelector('th')])
    room = 750
    expect(sync()).toEqual([])
    room = 1200
    expect(sync()).toEqual([table.querySelector('th')])
    body.dataset['readingWidth'] = 'full'
    expect(sync()).toEqual([])
    expect(table.dataset['wideTable']).toBeUndefined()
  } finally {
    body.remove()
  }
})
