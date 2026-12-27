// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { pieceCodeBlocks } from './CodeCopy'
import type { ShownPiece } from './dom'

function piece(key: string, html: string): ShownPiece {
  const holder = document.createElement('div')
  holder.innerHTML = html
  return { key, line: 1, offset: 0, nodes: Array.from(holder.childNodes), marked: [] }
}

describe('the code blocks of the pieces shown', () => {
  it('lists the fenced blocks with text, in order, but not front matter or empty blocks', () => {
    const pieces = [
      piece('a', '<pre class="frontmatter"><code>title: A</code></pre><pre><code>one</code></pre>'),
      piece('b', '<p>prose</p><pre><code></code></pre><pre><code>\n</code></pre>'),
      piece('c', '<div class="code-block"><pre><code>two</code></pre></div>'),
    ]
    expect(pieceCodeBlocks(pieces).map(({ block }) => block.textContent)).toEqual(['one', 'two'])
  })

  it('retains the same tools for a patched block until its available actions change', () => {
    const current = piece('a', '<pre><code>one\n</code></pre>')
    const first = pieceCodeBlocks([current])[0]!
    const patch = (text: string) => {
      first.block.querySelector('code')!.textContent = text
      current.nodes = [...current.nodes]
      return pieceCodeBlocks([current])[0]!
    }
    expect(patch('x'.repeat(200_000))).toBe(first)
    expect(patch('x\n'.repeat(11))).toBe(first)
    const long = patch('x\n'.repeat(11) + 'end')
    expect(long).not.toBe(first)
    expect(long.foldable).toBe(true)
    expect(patch('x\n'.repeat(5000))).toBe(long)
    first.block.classList.add('with-line-numbers')
    expect(patch('x\n'.repeat(5000))).not.toBe(long)
  })

  it('reads a piece once while it stays shown', () => {
    const kept = piece('a', '<pre><code>one</code></pre>')
    const first = pieceCodeBlocks([kept])
    kept.nodes[0]!.textContent = ''
    expect(pieceCodeBlocks([kept, piece('b', '<pre><code>two</code></pre>')])).toEqual([
      first[0],
      expect.objectContaining({ block: expect.objectContaining({ textContent: 'two' }) }),
    ])
  })

  it('reads a piece left waiting again once it is built', () => {
    const waiting: ShownPiece = { key: 'a', line: 1, offset: 0, nodes: [], marked: [], pending: [] }
    expect(pieceCodeBlocks([waiting])).toEqual([])
    waiting.nodes = piece('a', '<pre><code>one</code></pre>').nodes
    delete waiting.pending
    expect(pieceCodeBlocks([waiting]).map(({ block }) => block.textContent)).toEqual(['one'])
  })
})
