// These controls belong to the preview, never to the note. The patcher
// leaves them alone (`UI_ATTRIBUTE`) and printing hides them.
import { memo, useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { writeClipboardText } from '../clipboard'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'
import { UI_ATTRIBUTE, type ShownPiece } from './dom'
import { useLocale } from '../liveLocale'

const FEEDBACK_MS = 1500

export function codeText(pre: Element): string {
  return (pre.querySelector(':scope > code')?.textContent ?? '').replace(/\n$/, '')
}

export interface CodeBlock {
  id: string
  block: HTMLElement
  host: HTMLElement
  numbered: boolean
  foldable: boolean
}

// Stop at the threshold rather than splitting a large block into lines.
function canFold(text: string) {
  let start = 0
  for (let line = 1; line < 12; line++) {
    start = text.indexOf('\n', start) + 1
    if (start === 0) return false
  }
  return start < text.length
}

// Retain both the React key and props while typing inside a mounted block.
// A new object would make Preview render again on every keystroke.
const byBlock = new WeakMap<HTMLElement, CodeBlock>()
let nextKey = 0
function describeBlock(block: HTMLElement): CodeBlock[] {
  const text = block.querySelector(':scope > code')?.textContent ?? ''
  if (text === '' || text === '\n') return []
  const old = byBlock.get(block)
  const host = buttonHost(block)
  const numbered = block.classList.contains('with-line-numbers')
  const foldable = canFold(text)
  if (old?.host === host && old.numbered === numbered && old.foldable === foldable) return [old]
  const entry = { id: old?.id ?? String(++nextKey), block, host, numbered, foldable }
  byBlock.set(block, entry)
  return [entry]
}

const CODE_BLOCK = 'pre:not(.frontmatter)'

// Keyed by the node list, which a piece waiting to be built (`buildPending`) gets anew.
const blocksOf = new WeakMap<readonly ChildNode[], CodeBlock[]>()

/**
 * The fenced code blocks of `pieces` that have text to copy (front matter is shown as code, but
 * is not a code block). Runs after every rendering: a piece the page kept is read once.
 */
export function pieceCodeBlocks(pieces: readonly ShownPiece[]): CodeBlock[] {
  return pieces.flatMap((piece) => {
    let blocks = blocksOf.get(piece.nodes)
    if (!blocks) {
      const found: HTMLElement[] = []
      for (const node of piece.nodes) {
        if (!(node instanceof HTMLElement)) continue
        if (node.matches(CODE_BLOCK)) found.push(node)
        found.push(...node.querySelectorAll<HTMLElement>(CODE_BLOCK))
      }
      blocks = found.flatMap(describeBlock)
      blocksOf.set(piece.nodes, blocks)
    }
    return blocks
  })
}

type State = 'idle' | 'copied' | 'failed'

const LABELS = {
  idle: 'preview.copyCode',
  copied: 'preview.codeCopied',
  failed: 'preview.codeCopyFailed',
} as const

const ICONS = { idle: 'code.copy', copied: 'code.copied', failed: 'code.copyFailed' } as const

// Find must reveal a folded match before measuring its position.
const foldedBlocks = new WeakMap<Element, () => void>()
export function expandCode(block: Element) {
  const expand = foldedBlocks.get(block)
  expand?.()
  return !!expand
}

// Kept from rendering again with the preview: each button's icon reads the appearance.
const CopyButton = memo(function CopyButton({ block, numbered, foldable }: CodeBlock) {
  useLocale()
  const [wrapped, setWrapped] = useState(false)
  const [folded, setFolded] = useState(false)
  if (folded && !foldable) setFolded(false)
  useLayoutEffect(() => {
    if (!folded) return
    foldedBlocks.set(block, () => setFolded(false))
    return () => {
      foldedBlocks.delete(block)
    }
  }, [block, folded])

  const [state, setState] = useState<State>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [state])

  const copy = () => {
    const text = codeText(block)
    if (text === '') return
    // Through Rust, which takes any block a note can hold (writeClipboardText).
    writeClipboardText(text).then(
      () => setState('copied'),
      () => {
        console.warn('W_CODE_COPY_FAILED')
        setState('failed')
      },
    )
  }

  const wrapLabel = t(numbered ? 'preview.wrapNumberedCode' : 'preview.wrapCode')
  const foldLabel = t(folded ? 'preview.expandCode' : 'preview.collapseCode')
  const label = t(LABELS[state])
  return (
    <span className="code-tools" {...{ [UI_ATTRIBUTE]: '' }}>
      <button
        type="button"
        className="code-copy"
        aria-live="polite"
        data-state={state}
        aria-label={label}
        title={label}
        onClick={copy}
      >
        <Icon name={ICONS[state]} size="sm" />
      </button>
      <button
        type="button"
        className="code-wrap"
        aria-pressed={wrapped}
        aria-label={wrapLabel}
        title={wrapLabel}
        data-label={t('preview.wrapShort')}
        disabled={folded}
        onClick={() => setWrapped(!wrapped)}
      />
      {foldable && (
        <button
          type="button"
          className="code-fold"
          aria-expanded={!folded}
          aria-label={foldLabel}
          title={foldLabel}
          onClick={() => setFolded(!folded)}
        >
          <Icon name="disclosure.open" size="sm" />
        </button>
      )}
    </span>
  )
})

function buttonHost(block: HTMLElement): HTMLElement {
  const header = block.parentElement?.matches('.code-block')
    ? block.parentElement.querySelector<HTMLElement>(':scope > .code-header')
    : null
  return header ?? block
}

export function CodeCopyButtons({ blocks }: { blocks: readonly CodeBlock[] }) {
  return blocks.map((item) => createPortal(<CopyButton {...item} />, item.host, item.id))
}
