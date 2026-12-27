// @vitest-environment happy-dom
import { autocompletion, completionStatus, startCompletion } from '@codemirror/autocomplete'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { codeBlocks, languageSource } from './codeBlocks'
import { imeKeys } from './imeKeys'
import { writeFocusTracking } from './write/focus'
import { writeMode } from './write'
import { noteMarkdown } from './markdown'
import { pasteUrls } from './paste'

let mounted: EditorView | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
})

function editor(doc = 'old', anchor = 0, head = doc.length) {
  const state = EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [history(), noteMarkdown, pasteUrls],
  })
  mounted = new EditorView({ state, parent: document.body })
  return mounted
}

function paste(view: EditorView, parts: Record<string, string>, file?: File) {
  const data = new DataTransfer()
  if (file) data.items.add(file)
  for (const [kind, text] of Object.entries(parts)) data.setData(kind, text)
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: data })
  view.contentDOM.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
}

describe('clipboard formats', () => {
  it('accepts a language before pasting tabbed code in Write, undoing the paste alone', async () => {
    const view = new EditorView({
      parent: document.body,
      doc: '```rus\n\n```',
      selection: { anchor: 6 },
      extensions: [
        imeKeys(),
        history(),
        autocompletion({ override: [languageSource], interactionDelay: 0 }),
        writeFocusTracking,
        writeMode(),
        noteMarkdown,
        pasteUrls,
        codeBlocks(),
      ],
    })
    mounted = view
    const enter = (isComposing: boolean) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing,
        bubbles: true,
        cancelable: true,
      })
      view.contentDOM.dispatchEvent(event)
    }
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    enter(true)
    expect(view.state.doc.toString()).toBe('```rus\n\n```')
    enter(false)
    const chosen = view.state
    expect(chosen.doc.toString()).toBe('```rust\n\n```')
    paste(view, { 'text/plain': 'x\t=\t1;\ny\t=\t2;\n' })
    expect(view.state.doc.toString()).toBe('```rust\nx\t=\t1;\ny\t=\t2;\n```')
    expect(undo(view)).toBe(true)
    expect(view.state.doc.eq(chosen.doc)).toBe(true)
    expect(view.state.selection.eq(chosen.selection)).toBe(true)
    enter(false)
    expect(view.state.selection.main.head).toBe(chosen.doc.line(2).from)
    expect(view.state.doc.eq(chosen.doc)).toBe(true)
  })

  it('does not delete a selection for empty or unsupported clipboard contents', () => {
    const view = editor()
    const before = view.state
    paste(view, {})
    paste(view, { 'application/octet-stream': 'binary' })
    paste(view, {}, new File(['binary'], 'data.bin'))
    expect(view.state.doc.eq(before.doc)).toBe(true)
    expect(view.state.selection.eq(before.selection)).toBe(true)
  })

  it('leaves supported files to the attachment handler before clipboard text', () => {
    const received: string[] = []
    const attachments = EditorView.domEventHandlers({
      paste(event) {
        const file = event.clipboardData?.files[0]
        if (!file) return false
        received.push(file.type)
        event.preventDefault()
        return true
      },
    })
    const view = new EditorView({
      doc: 'old',
      parent: document.body,
      extensions: [attachments, pasteUrls],
    })
    mounted = view
    for (const type of ['image/png', 'application/pdf'])
      paste(view, { 'text/html': '<p>extra</p>' }, new File(['binary'], 'asset', { type }))
    expect(received).toEqual(['image/png', 'application/pdf'])
    expect(view.state.doc.toString()).toBe('old')
  })

  it('keeps the copied text when both text and HTML are available', () => {
    const view = editor()
    paste(view, { 'text/plain': 'Tea', 'text/html': '<b>Tea</b>' })
    expect(view.state.doc.toString()).toBe('Tea')
  })

  it('links a selection for a single URI-list address without plain text', () => {
    const view = editor()
    paste(view, { 'text/uri-list': 'https://example.org' })
    expect(view.state.doc.toString()).toBe('[old](https://example.org)')
  })

  it('imports an HTML-only selection as sanitized Markdown in one undo step', async () => {
    const view = editor()
    const before = view.state
    paste(view, {
      'text/html':
        '<p><strong>Tea</strong> and <a href="https://example.org">Coffee</a></p><script>alert(1)</script>',
    })
    const expected = '**Tea** and [Coffee](https://example.org)'
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe(expected))
    expect(view.state.selection.main.head).toBe(expected.length)
    expect(undo(view)).toBe(true)
    expect(view.state.doc.eq(before.doc)).toBe(true)
    expect(view.state.selection.eq(before.selection)).toBe(true)
    expect(redo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe(expected)
  })

  it('pastes visible HTML text rather than formatting inside a code block', async () => {
    const view = editor('~~~js\nold\n~~~', 6, 9)
    paste(view, { 'text/html': '<pre><strong>if</strong> (x &lt; 1)\n  foo()</pre>' })
    await vi.waitFor(() =>
      expect(view.state.doc.toString()).toBe('~~~js\nif (x < 1)\n  foo()\n~~~'),
    )
  })

  it('does not import an image, an empty fragment or an executable address', async () => {
    const view = editor()
    for (const html of [
      '<img src="https://example.org/tracker.png">',
      '<script>void 0</script>',
      '<style>body { color:red }</style>',
      '<iframe src="https://example.org"></iframe>',
      '<div></div>',
      '<b>' + 'x'.repeat(256 * 1024) + '</b>',
    ]) {
      paste(view, { 'text/html': html })
      await import('./clipboardHtml')
      await Promise.resolve()
      expect(view.state.doc.toString()).toBe('old')
    }
    paste(view, { 'text/html': '<a href="javascript:alert(1)">safe label</a>' })
    await vi.waitFor(() => expect(view.state.doc.toString()).toContain('safe label'))
    expect(view.state.doc.toString()).not.toContain('javascript:')
  })

  it('preserves list structure and inline code from an HTML-only clipboard', async () => {
    const view = editor()
    paste(view, { 'text/html': '<ul><li>First</li><li>Use <code>echo</code></li></ul>' })
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe('- First\n- Use `echo`'))
  })

  it('keeps pipes and line breaks within a table cell', async () => {
    const doc = '| A | B |\n| - | - |\n| old | keep |'
    const at = doc.indexOf('old')
    const view = editor(doc, at, at + 3)
    paste(view, { 'text/html': '<span>A|B<br>next</span>' })
    await vi.waitFor(() => expect(view.state.doc.toString()).toBe(doc.replace('old', 'A\\|B next')))
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe(doc)
  })

  it('cannot apply a delayed HTML conversion after another edit', async () => {
    const view = editor()
    paste(view, { 'text/html': '<strong>old clipboard</strong>' })
    view.dispatch({ changes: { from: 0, insert: 'new ' } })
    await import('./clipboardHtml')
    await Promise.resolve()
    expect(view.state.doc.toString()).toBe('new old')
  })
})
