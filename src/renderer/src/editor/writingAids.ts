import { syntaxTree } from '@codemirror/language'
import {
  Compartment,
  Transaction,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { ySyncAnnotation } from 'y-codemirror.next'
import { clamp } from '../../../core/clamp'

export interface WritingAids {
  center: boolean
  paragraph: boolean
}

export const writingSlot = new Compartment()

const active = Decoration.line({ class: 'cm-writing-current' })
const BLOCK = /^(?:Paragraph|Task|FencedCode|CodeBlock|SetextHeading[12]|FrontMatter)$/

/** Use the available syntax tree only. A still-unparsed paragraph starts as its caret line. */
export function paragraphMarks(
  state: EditorState,
  visible: readonly { from: number; to: number }[],
) {
  const { doc, selection } = state
  const { head, empty } = selection.main
  if (!empty || selection.ranges.length !== 1) return Decoration.none
  const line = doc.lineAt(head)
  let from = line.from
  let to = line.to
  const node = syntaxTree(state).resolve(head, head === from ? 1 : -1)
  for (let current: SyntaxNode | null = node; current; current = current.parent) {
    if (BLOCK.test(current.name)) {
      from = current.from
      to = current.to
      break
    }
  }

  const marks: Range<Decoration>[] = []
  let last = -1
  for (const visiblePart of visible) {
    if (visiblePart.to < from || visiblePart.from > to) continue
    const first = doc.lineAt(Math.max(from, visiblePart.from)).number
    const end = doc.lineAt(Math.min(to, visiblePart.to)).number
    for (let n = Math.max(first, last + 1); n <= end; n++)
      marks.push(active.range(doc.line(n).from))
    last = end
  }
  return Decoration.set(marks)
}

const spotlight = ViewPlugin.define(
  (view) => ({
    marks: paragraphMarks(view.state, view.visibleRanges),
    update(update: ViewUpdate) {
      if (
        update.selectionSet ||
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      ) {
        this.marks = paragraphMarks(update.state, update.view.visibleRanges)
      }
    },
  }),
  { decorations: (plugin) => plugin.marks },
)

const contrast = EditorView.baseTheme({
  '&.cm-focused .cm-content > .cm-line': { transition: 'var(--writing-transition, none)' },
  '&.cm-focused .cm-content:has(> .cm-writing-current) > .cm-line:not(.cm-writing-current, :hover)':
    {
      // Preserve the contrast of syntax colors, search highlights and inline widgets.
      color: 'var(--writing-context)',
    },
})

/** A caret's visual midpoint in the viewport, clamped to the real scroll range. */
export function centerScroll(
  { top, height, extent }: { top: number; height: number; extent: number },
  caret: number,
): number | undefined {
  if (height <= 0 || extent <= height) return undefined
  const next = clamp(top + caret - height / 2, 0, extent - height)
  return Math.abs(top - next) < 1 ? undefined : next
}

function manualInput(tr: Transaction) {
  if (
    tr.annotation(Transaction.remote) ||
    tr.annotation(ySyncAnnotation) ||
    tr.isUserEvent('input.type.compose')
  )
    return false
  return (
    tr.isUserEvent('input') ||
    tr.isUserEvent('delete') ||
    (tr.isUserEvent('select') && !tr.isUserEvent('select.pointer'))
  )
}

/** Center the visual line, including a wrapped line. No smooth animation competing with typing. */
function typewriter(scroller: HTMLElement) {
  return ViewPlugin.define((view) => {
    const key = {}
    let generation = 0
    const cancel = () => {
      generation++
    }
    const schedule = () => {
      const { state } = view
      if (
        !view.hasFocus ||
        state.readOnly ||
        !state.selection.main.empty ||
        state.selection.ranges.length !== 1
      )
        return
      const mine = ++generation
      view.requestMeasure({
        key,
        read(current) {
          if (
            mine !== generation ||
            !current.hasFocus ||
            current.composing ||
            current.state.doc !== state.doc ||
            !current.state.selection.eq(state.selection)
          )
            return
          const { head, assoc } = state.selection.main
          const rect = current.coordsAtPos(head, assoc || 1)
          if (!rect) return
          const top = scroller.getBoundingClientRect().top + scroller.clientTop
          return centerScroll(
            {
              top: scroller.scrollTop,
              height: scroller.clientHeight,
              extent: scroller.scrollHeight,
            },
            (rect.top + rect.bottom) / 2 - top,
          )
        },
        write(top) {
          if (mine === generation && top !== undefined) scroller.scrollTop = top
        },
      })
    }
    // A wheel gesture or pointer drag always takes precedence over a pending scroll.
    scroller.addEventListener('wheel', cancel, { passive: true })
    scroller.addEventListener('pointerdown', cancel)
    view.contentDOM.addEventListener('compositionstart', cancel)
    view.contentDOM.addEventListener('compositionend', schedule)
    return {
      update(update) {
        if (!view.composing && update.transactions.some(manualInput)) schedule()
      },
      destroy() {
        cancel()
        scroller.removeEventListener('wheel', cancel)
        scroller.removeEventListener('pointerdown', cancel)
        view.contentDOM.removeEventListener('compositionstart', cancel)
        view.contentDOM.removeEventListener('compositionend', schedule)
      },
    }
  })
}

export function writingExtensions(aids: WritingAids | undefined, scroller: HTMLElement): Extension {
  return [aids?.paragraph ? [spotlight, contrast] : [], aids?.center ? typewriter(scroller) : []]
}
