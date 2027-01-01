// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import type { ShownPiece } from './dom'
import { previewTargets } from './targets'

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
  const scan = vi.spyOn(root, 'querySelectorAll')
  later.nodes = piece(
    '<div data-devot-island="math"></div><table></table><a data-remote-image-host="test.invalid"></a>',
  ).nodes
  const next = previewTargets([later, kept])
  expect(next.islands).toEqual([later.nodes[0], root.lastElementChild])
  expect(next.hosts).toEqual(first.hosts)
  expect(scan).not.toHaveBeenCalled()
  root.replaceChildren()
  kept.nodes = [root]
  expect(previewTargets([kept]).islands).toEqual([])
  expect(previewTargets([kept]).hosts).toEqual([])
})
