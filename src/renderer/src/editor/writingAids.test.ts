// @vitest-environment happy-dom
import { markdown } from '@codemirror/lang-markdown'
import { EditorSelection, EditorState, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { centerScroll, paragraphMarks, writingExtensions, writingSlot } from './writingAids'

function marked(doc: string, cursor: number, only?: { from: number; to: number }) {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: markdown() })
  const marks = paragraphMarks(state, [only ?? { from: 0, to: doc.length }])
  const rows: number[] = []
  marks.between(0, doc.length, (from) => void rows.push(state.doc.lineAt(from).number))
  return rows
}

describe('paragraph focus', () => {
  it('follows the whole soft-wrapped Markdown paragraph, including composed text', () => {
    const doc = '# Draft\n\n\u4eca\u5929\u5199\u4f5c\ne\u0301lan 👩🏽‍💻\nlast\n\nNext'
    expect(marked(doc, doc.indexOf('lan'))).toEqual([3, 4, 5])
    expect(marked(doc, doc.indexOf('\u4eca\u5929'))).toEqual([3, 4, 5])
    expect(marked(doc, doc.length)).toEqual([7])
    expect(marked(doc, 0)).toEqual([1])
  })

  it('keeps a fenced block together, clipping decorations to visible ranges', () => {
    const doc = '# Draft\n\n```ts\nlet a = 3\nlet b = 1\n```\n'
    const at = doc.indexOf('let a')
    expect(marked(doc, at)).toEqual([3, 4, 5, 6])
    expect(marked(doc, at, { from: at, to: at + 12 })).toEqual([4, 5])
  })

  it('does not dim text during selections or with multiple carets', () => {
    for (const selection of [
      EditorSelection.single(2, 5),
      EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(4)]),
    ]) {
      const state = EditorState.create({
        doc: 'one\ntwo',
        selection,
        extensions: EditorState.allowMultipleSelections.of(true),
      })
      expect(paragraphMarks(state, [{ from: 0, to: 7 }]).size).toBe(0)
    }
  })

  it('follows the caret when enabled and removes its decorations when disabled', () => {
    const scroller = document.createElement('div')
    document.body.append(scroller)
    const doc = '# First\n\nSecond\nparagraph'
    view = new EditorView({
      parent: scroller,
      doc,
      extensions: [markdown(), writingSlot.of([])],
    })
    const marks = () =>
      [...scroller.querySelectorAll('.cm-writing-current')].map((line) => line.textContent)
    expect(marks()).toEqual([])
    view.dispatch({
      effects: writingSlot.reconfigure(
        writingExtensions({ center: false, paragraph: true }, scroller),
      ),
    })
    expect(marks()).toEqual(['# First'])
    view.dispatch({ selection: { anchor: doc.length }, userEvent: 'select' })
    expect(marks()).toEqual(['Second', 'paragraph'])
    view.dispatch({ effects: writingSlot.reconfigure([]) })
    expect(marks()).toEqual([])
    expect(view.state.doc.toString()).toBe(doc)
    expect(view.state.selection.main.head).toBe(doc.length)
  })

  it('changes only the surrounding text ink, preserving syntax and widget contrast', () => {
    const scroller = document.createElement('div')
    document.body.append(scroller)
    view = new EditorView({
      parent: scroller,
      doc: 'one\n\ntwo',
      extensions: writingExtensions({ paragraph: true, center: false }, scroller),
    })
    const styles = Array.from(document.querySelectorAll('style'), (node) => node.textContent).join(
      '\n',
    )
    const rule = styles.match(/\.cm-content:has\(> \.cm-writing-current\)[^{]*\{([^}]*)\}/)?.[1]
    expect(rule).toContain('var(--writing-context)')
    expect(rule).not.toContain('opacity:')
  })

  it('does not decorate a long off-screen block or walk the entire document', () => {
    const doc = 'a\n'.repeat(100_000)
    const state = EditorState.create({ doc, selection: { anchor: doc.length } })
    const visit = vi.spyOn(state.doc, 'lineAt')
    try {
      expect(paragraphMarks(state, [{ from: 0, to: 50 }]).size).toBe(0)
      expect(visit.mock.calls.length).toBeLessThan(10)
    } finally {
      visit.mockRestore()
    }
  })
})

let view: EditorView | undefined

afterEach(() => {
  view?.destroy()
  view = undefined
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('typewriter scrolling', () => {
  it('clamps to the page and ignores subpixel wobble and hidden scrollers', () => {
    const at = { top: 500, height: 400, extent: 1200 }
    expect(centerScroll(at, 350)).toBe(650)
    expect(centerScroll({ ...at, top: 10 }, 24)).toBe(0)
    expect(centerScroll({ ...at, top: 780 }, 395)).toBe(800)
    expect(centerScroll(at, 199.5)).toBeUndefined()
    expect(centerScroll({ ...at, height: 0 }, 200)).toBeUndefined()
    expect(centerScroll({ ...at, extent: 120 }, 80)).toBeUndefined()
  })

  it('centers local edits and keyboard moves, ignoring pointers, selection, IME and remote changes', () => {
    const scroller = document.createElement('div')
    document.body.append(scroller)
    Object.defineProperties(scroller, {
      clientHeight: { value: 400 },
      scrollHeight: { value: 1000 },
    })
    view = new EditorView({
      parent: scroller,
      doc: 'abcdef',
      extensions: writingExtensions({ center: true, paragraph: false }, scroller),
    })
    const current = view
    vi.spyOn(current, 'hasFocus', 'get').mockReturnValue(true)
    const composing = vi.spyOn(current, 'composing', 'get').mockReturnValue(false)
    vi.spyOn(current, 'coordsAtPos').mockReturnValue({ top: 340, bottom: 360, left: 1, right: 2 })
    const measure = vi.spyOn(current, 'requestMeasure').mockImplementation(() => undefined)
    const latest = () => measure.mock.calls.findLast(([request]) => request?.key !== undefined)?.[0]
    current.dispatch({ selection: { anchor: 1 }, userEvent: 'select.pointer' })
    current.dispatch({ selection: { anchor: 1, head: 4 }, userEvent: 'select' })
    current.dispatch({
      changes: { from: 0, insert: '\u524d' },
      annotations: Transaction.remote.of(true),
    })
    composing.mockReturnValue(true)
    current.dispatch({ selection: { anchor: 4 }, userEvent: 'input.type.compose' })
    expect(latest()).toBeUndefined()
    composing.mockReturnValue(false)
    current.dispatch({ selection: { anchor: 3 }, userEvent: 'input.type.compose' })
    expect(latest()).toBeUndefined()
    current.dispatch({ selection: { anchor: 5 }, userEvent: 'select' })
    const pending = latest()!
    scroller.dispatchEvent(new WheelEvent('wheel'))
    pending.write!(pending.read(current), current)
    expect(scroller.scrollTop).toBe(0)
    current.dispatch({
      changes: { from: 5, insert: '🙂' },
      selection: { anchor: 7 },
      userEvent: 'input.type',
    })
    const request = latest()!
    request.write!(request.read(current), current)
    expect(scroller.scrollTop).toBe(150)
  })
})
