import { history, undo } from '@codemirror/commands'
import { CompletionContext } from '@codemirror/autocomplete'
import { ensureSyntaxTree, indentUnit } from '@codemirror/language'
import { EditorSelection, EditorState, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'

const look = vi.hoisted(() => ({ iconStyle: 'sfSymbols' }))
vi.mock('../editorSettings', async (original) => ({
  ...(await original<typeof import('../editorSettings')>()),
  editorSettings: () => ({ iconStyle: look.iconStyle }),
}))
import {
  blockAt,
  codeTarget,
  setCodeLanguage,
  codeForTarget,
  blockDecorations,
  codeBlockLines,
  codeReturn,
  codeTab,
  copyText,
  fenceInfoAt,
  languageOptions,
  languageSource,
} from './codeBlocks'
import { languageForCode } from './codeLanguage'
import { FORMAT_COMMANDS } from './formats'
import { noteMarkdown } from './markdown'
import { setToolbarFocus, toolbarStateExtension } from './toolbarState'

// `^` marks the cursor.
function state(marked: string) {
  const at = marked.indexOf('^')
  const doc = at < 0 ? marked : marked.slice(0, at) + marked.slice(at + 1)
  const s = EditorState.create({
    doc,
    selection: EditorSelection.cursor(Math.max(0, at)),
    extensions: [noteMarkdown, indentUnit.of('  ')],
  })
  expect(ensureSyntaxTree(s, s.doc.length, 5000)).not.toBeNull()
  // Publish the completed parse for blockAt, as the editor's parseToView does.
  return s.update({}).state
}

const show = (s: EditorState) => {
  const head = s.selection.main.head
  const text = s.doc.toString()
  return text.slice(0, head) + '^' + text.slice(head)
}

/** Each boxed line as its number, then F (first), L (last), C (a closing fence). */
const boxed = (doc: string) =>
  codeBlockLines(state(doc)).map((l) => {
    const s = state(doc)
    const n = s.doc.lineAt(l.from).number
    return `${n}${l.first ? 'F' : ''}${l.last ? 'L' : ''}${l.closing ? 'C' : ''}`
  })

describe('codeBlockLines', () => {
  it('boxes every line of a closed block, its fences included', () => {
    expect(boxed('a\n\n```js\nx\n```\n\nb')).toEqual(['3F', '4', '5LC'])
    expect(boxed('```\n```')).toEqual(['1F', '2LC'])
  })

  it('boxes an unclosed block to the end of the note', () => {
    expect(boxed('a\n\n```\nx\n\ny')).toEqual(['3F', '4', '5', '6L'])
  })

  it('boxes a block in a list item from its fence line', () => {
    expect(boxed('- item\n  ```\n  x\n  ```\n- next')).toEqual(['2F', '3', '4LC'])
  })
})

describe('copyText', () => {
  const copied = (doc: string, pos: number) => {
    const s = state(doc)
    return copyText(s, blockAt(s, pos)!)
  }
  it('copies the code without its fences', () => {
    expect(copied('```js:file.js\nconst a = 1\n\n  b()\n```', 5)).toBe('const a = 1\n\n  b()')
    expect(copied('```\n```', 1)).toBe('')
    expect(copied('```\nx\ny', 1)).toBe('x\ny')
  })

  it('takes off the indentation of a block in a list item', () => {
    expect(copied('- item\n  ```\n  x\n    y\n  ```', 10)).toBe('x\n  y')
  })
})

describe('changing a fence from the body', () => {
  function session(doc: string) {
    const body = doc.lastIndexOf('example')
    let current = EditorState.create({
      doc,
      selection: EditorSelection.range(body, body + 7),
      extensions: [history(), noteMarkdown],
    })
    const target = codeTarget(current, body)!
    const view = {
      get state() {
        return current
      },
      dispatch: (spec: TransactionSpec) => {
        current = current.update(spec).state
      },
    } as unknown as EditorView
    return { target, view }
  }
  it('preserves the exact selection, metadata and container indent and undoes in one step', () => {
    const doc = '- item\n  ~~~  js:app.ts line=42 url=https://example.test\n  example()\n  ~~~'
    const { view, target } = session(doc)
    const before = view.state.doc.toString()
    expect(codeForTarget(view.state, target)).toBe('example()')
    expect(setCodeLanguage(view, target, 'typescript')).toBe(true)
    expect(view.state.doc.toString()).toBe(before.replace('js:', 'typescript:'))
    const range = view.state.selection.main
    expect(view.state.sliceDoc(range.from, range.to)).toBe('example')
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe(before)
  })

  it('copies and changes the visible block, even inside highlighted Markdown examples', async () => {
    await languageForCode('markdown')!.load()
    const sample = '```js\nexample()\n```'
    const { view, target } = session('~~~markdown\n' + sample + '\n~~~')
    expect(codeForTarget(view.state, target)).toBe(sample)
    expect(setCodeLanguage(view, target, 'typescript')).toBe(true)
    expect(view.state.doc.toString()).toBe('~~~typescript\n' + sample + '\n~~~')
  })

  it('unwraps just the outer block and keeps the example fences intact', async () => {
    await languageForCode('markdown')!.load()
    const example = '```js\nexample()\n```'
    const s = state('~~~markdown\n```js\n^example()\n```\n~~~')
    const unwrapped = s.update(FORMAT_COMMANDS.codeBlock(s)!).state
    expect(unwrapped.doc.toString()).toBe(example)
    expect(fenceInfoAt(state('~~~markdown\n```js^\nexample()\n```\n~~~'))).toBeNull()
  })

  it('can clear a language, add one before metadata and edit an unfinished fence', () => {
    for (const [head, alias, want] of [
      ['js:note.ts', '', ':note.ts'],
      ['line=5', 'go', 'go line=5'],
      ['', 'ts', 'ts'],
    ] as const) {
      const { view, target } = session('~~~' + head + '\nexample\n')
      expect(setCodeLanguage(view, target, alias)).toBe(true)
      expect(view.state.doc.toString()).toBe('~~~' + want + '\nexample\n')
    }
  })

  it('rejects a changed document, untrusted aliases, a read-only fence or active composition', () => {
    const { view, target } = session('~~~go\nexample\n~~~')
    const before = view.state.doc.toString()
    expect(setCodeLanguage(view, target, 'js\ncontent')).toBe(false)
    expect(setCodeLanguage({ ...view, composing: true } as EditorView, target, 'js')).toBe(false)
    expect(setCodeLanguage(view, { ...target, readOnly: true }, 'js')).toBe(false)
    expect(view.state.doc.toString()).toBe(before)
    view.dispatch({ changes: { from: 0, insert: 'intro\n' } })
    expect(codeForTarget(view.state, target)).toBeNull()
    expect(setCodeLanguage(view, target, 'ts')).toBe(false)
    expect(view.state.doc.toString()).toBe('intro\n' + before)
  })
})

describe('languageOptions', () => {
  it('lists every alias, matching fuzzily', () => {
    const all = languageOptions('')
    expect(all.length).toBeGreaterThan(150)
    expect(all.find((l) => l.alias === 'bash')?.name).toBe('Shell')
    expect(languageOptions('py')[0]).toMatchObject({ alias: 'py', name: 'Python' })
    expect(languageOptions('rs')[0]).toMatchObject({ alias: 'rs', name: 'Rust' })
    const js = languageOptions('js')
    expect(
      js
        .slice(0, 3)
        .map((l) => l.alias)
        .sort(),
    ).toEqual(['js', 'json', 'jsx'])
    expect(js[0]?.alias).toBe('js')
    expect(js.some((l) => l.alias === 'javascript')).toBe(true)
  })
})

describe('the language list', () => {
  const context = (marked: string, explicit: boolean) => {
    const s = state(marked)
    return new CompletionContext(s, s.selection.main.head, explicit)
  }

  it('opens on an opening fence when asked, or once a letter is typed', () => {
    expect(fenceInfoAt(state('```^\n\n```'))).toEqual({ fence: '```', from: 3, to: 3 })
    expect(languageSource(context('```^\n\n```', true))?.options.length).toBeGreaterThan(150)
    expect(languageSource(context('```^', false))).toBeNull()
    const typed = languageSource(context('```rus^', false))
    expect(typed?.from).toBe(3)
    expect(typed?.options[0]?.label).toBe('rust')
    expect(typed?.options[0]?.displayLabel).toBe('```rust')
  })

  it('changes only the language word while keeping the filename, source and spacing', () => {
    const pick = (source: string, alias: string) => {
      const cx = context(source, true)
      const result = languageSource(cx)!
      const option = result.options.find((o) => o.label === alias)!
      let current = cx.state
      const view = {
        get state() {
          return current
        },
        dispatch: (spec: TransactionSpec) => {
          current = current.update(spec).state
        },
      } as unknown as EditorView
      if (typeof option.apply === 'function') option.apply(view, option, result.from, result.to!)
      return show(current)
    }
    expect(pick('~~~j^s:demo.py line=4-8 title="Hello World"\nbody\n~~~', 'java')).toBe(
      '~~~java^:demo.py line=4-8 title="Hello World"\nbody\n~~~',
    )
    expect(pick('~~~  p^y:demo.js\nbody\n~~~', 'python')).toBe('~~~  python^:demo.js\nbody\n~~~')
    expect(pick('~~~^line=4-8 url=https://example.test\nbody\n~~~', 'js')).toBe(
      '~~~js^ line=4-8 url=https://example.test\nbody\n~~~',
    )
    expect(pick('~~~^', 'js')).toBe('~~~js^')
    expect(pick('~~~^:demo.go\nbody\n~~~', 'go')).toBe('~~~go^:demo.go\nbody\n~~~')
    expect(fenceInfoAt(state('~~~js:fi^le.js'))).toBeNull()
    expect(fenceInfoAt(state('~~~tit^le=x'))).toBeNull()
  })

  it('rejects a stale or read-only language completion instead of changing an unrelated line', () => {
    const cx = context('~~~p^y\nbody\n~~~', true)
    const result = languageSource(cx)!
    const option = result.options.find((o) => o.label === 'python')!
    const dispatch = vi.fn<(spec: TransactionSpec) => void>()
    const readonly = EditorState.create({
      doc: cx.state.doc,
      selection: cx.state.selection,
      extensions: [noteMarkdown, EditorState.readOnly.of(true)],
    })
    for (const current of [state('paragraph^'), readonly, state('~~~go\nx\n~~~\n\n~~~p^y')]) {
      const view = { state: current, dispatch } as unknown as EditorView
      if (typeof option.apply === 'function') option.apply(view, option, result.from, result.to!)
    }
    expect(dispatch).not.toHaveBeenCalled()
    expect(
      languageSource(new CompletionContext(readonly, readonly.selection.main.head, true)),
    ).toBeNull()
  })

  it('stays closed off the opening fence', () => {
    expect(fenceInfoAt(state('```\nx^\n```'))).toBeNull()
    expect(fenceInfoAt(state('```\nx\n```^'))).toBeNull()
    expect(fenceInfoAt(state('``^`'))).toBeNull()
    expect(fenceInfoAt(state('```js x^'))).toBeNull()
  })
})

describe('Code Block', () => {
  it('puts the cursor right after the opening fence of a new block', () => {
    const s = state('^')
    expect(show(s.update(FORMAT_COMMANDS.codeBlock(s)!).state)).toBe('```^\n\n```')
    const t = state('Intro\n\n^')
    expect(show(t.update(FORMAT_COMMANDS.codeBlock(t)!).state)).toBe('Intro\n\n```^\n\n```')
  })

  it('still wraps a line with text, the cursor staying in it', () => {
    const s = state('co^de')
    expect(show(s.update(FORMAT_COMMANDS.codeBlock(s)!).state)).toBe('```\nco^de\n```')
  })
})

describe('typing in a block', () => {
  const run = (marked: string, command: typeof codeReturn) => {
    const s = state(marked)
    const tr = command(s)
    return tr && show(s.update(tr).state)
  }

  it('enters the single blank line created by Code Block without another history edit', () => {
    const before = state('Intro\n\n^')
    const made = before.update(FORMAT_COMMANDS.codeBlock(before)!).state
    const enter = made.update(codeReturn(made)!)
    expect(enter.docChanged).toBe(false)
    expect(show(enter.state)).toBe('Intro\n\n```\n^\n```')
    expect(run('> ~~~js^\n> \n> ~~~', codeReturn)).toBe('> ~~~js\n> ^\n> ~~~')
    expect(run('- a\n  ```ts^\n  \n  ```', codeReturn)).toBe('- a\n  ```ts\n  ^\n  ```')
  })

  it('still splits the header or inserts a line before real code', () => {
    expect(run('```p^y\n\n```', codeReturn)).toBe('```p\n^y\n\n```')
    expect(run('```js^\nx\n```', codeReturn)).toBe('```js\n^\nx\n```')
    expect(run('```js^\n\n', codeReturn)).toBe('```js\n^\n\n')
  })

  it('leaves read-only blocks unchanged on Enter and Tab', () => {
    const source = state('```js\nx^\n```')
    const locked = EditorState.create({
      doc: source.doc,
      selection: source.selection,
      extensions: [noteMarkdown, EditorState.readOnly.of(true)],
    })
    expect(codeReturn(locked)).toBeNull()
    expect(codeTab(locked)).toBeNull()
  })

  it('starts a new line with the indent of the line before', () => {
    expect(run('```\n    ab^\n```', codeReturn)).toBe('```\n    ab\n    ^\n```')
    expect(run('```\n\tab^\n```', codeReturn)).toBe('```\n\tab\n\t^\n```')
    expect(run('```\n  ^  ab\n```', codeReturn)).toBe('```\n  \n  ^  ab\n```')
    expect(run('```js^\n```', codeReturn)).toBe('```js\n^\n```')
    expect(run('- a\n  ```\n  x^\n  ```', codeReturn)).toBe('- a\n  ```\n  x\n  ^\n  ```')
    expect(run('- a\n  ```\n    x^\n  ```', codeReturn)).toBe('- a\n  ```\n    x\n    ^\n  ```')
    expect(run('> ```\n>   x^\n> ```', codeReturn)).toBe('> ```\n>   x\n>   ^\n> ```')
    expect(run('```\nx\n```^', codeReturn)).toBeNull()
    expect(run('text^', codeReturn)).toBeNull()
  })

  it('indents one unit more after an opening bracket', () => {
    expect(run('```\nif (a) {^\n```', codeReturn)).toBe('```\nif (a) {\n  ^\n```')
    expect(run('```\n  xs = [^\n```', codeReturn)).toBe('```\n  xs = [\n    ^\n```')
    expect(run('```\nf(  ^\n```', codeReturn)).toBe('```\nf(\n  ^\n```')
  })

  it('puts the closing bracket on its own line between a pair', () => {
    expect(run('```\n  f() {^}\n```', codeReturn)).toBe('```\n  f() {\n    ^\n  }\n```')
    expect(run('```\n[^]\n```', codeReturn)).toBe('```\n[\n  ^\n]\n```')
  })

  it("indents by the block's language", () => {
    expect(run('```py\ndef f(x):^\n```', codeReturn)).toBe('```py\ndef f(x):\n    ^\n```')
    expect(run('```python\ndef f(x):\n    return x^\n```', codeReturn)).toBe(
      '```python\ndef f(x):\n    return x\n^\n```',
    )
    expect(run('```go\nfunc main() {^}\n```', codeReturn)).toBe('```go\nfunc main() {\n\t^\n}\n```')
    expect(run('- a\n  ```yaml\n  jobs:^\n  ```', codeReturn)).toBe(
      '- a\n  ```yaml\n  jobs:\n    ^\n  ```',
    )
  })

  it("follows the indent the block's lines already use", () => {
    expect(run('```py\nif a:\n  b = 1\nif c:^\n```', codeReturn)).toBe(
      '```py\nif a:\n  b = 1\nif c:\n  ^\n```',
    )
    expect(run('```js\nif (a) {\n\tb()\n}\nif (c) {^\n```', codeReturn)).toBe(
      '```js\nif (a) {\n\tb()\n}\nif (c) {\n\t^\n```',
    )
  })

  it("inserts the block's indent unit on Tab", () => {
    expect(run('```go\n^x\n```', codeTab)).toBe('```go\n\t^x\n```')
    expect(run('```py\n^x\n```', codeTab)).toBe('```py\n    ^x\n```')
  })

  it('takes the indent from a block beyond the initial parse viewport', () => {
    const s = state('Paragraph.\n\n'.repeat(400) + '~~~py\n^x\n~~~')
    expect(codeTab(s)?.changes.insert).toBe('    ')
  })

  it('never samples a short block twice, including at the boundary between sample windows', () => {
    for (const count of [1, 63, 64, 65, 127, 128]) {
      const s = state('\tbefore\n\n~~~py\n^\n' + 'plain\n'.repeat(count - 1) + '~~~')
      const line = vi.spyOn(s.doc, 'line')
      try {
        expect(codeTab(s)?.changes.insert).toBe('    ')
        expect(line.mock.calls.length).toBe(count)
      } finally {
        line.mockRestore()
      }
    }
  })

  it('reads a bounded sample for indentation even deep inside a long block', () => {
    const filler = 'no_indent()\n'.repeat(2500)
    const s = state('~~~py\n' + filler + '  use_two()\nif ok:^\n' + filler + '~~~')
    const line = vi.spyOn(s.doc, 'line')
    try {
      expect(codeReturn(s)?.changes?.insert).toBe('\n  ')
      expect(line.mock.calls.length).toBeLessThan(160)
      line.mockClear()
      expect(codeTab(s)?.changes.insert).toBe('  ')
      expect(line.mock.calls.length).toBeLessThan(160)
    } finally {
      line.mockRestore()
    }
  })

  it('uses the start of the block when nearby code has no indentation and ignores following notes', () => {
    const filler = 'plain\n'.repeat(1200)
    const s = state('~~~go\n    four\n' + filler + 'f() {^\n~~~\n\n\tother')
    expect(codeReturn(s)?.changes?.insert).toBe('\n    ')
    const quote = state('> ~~~py\n> def f():^\n\n\t\t\toutside')
    expect(codeReturn(quote)?.changes?.insert).toBe('\n>     ')
  })

  it('does not inspect other lines for a plain Return or one on the opener', () => {
    const s = state('~~~py\n' + 'plain\n'.repeat(200) + '    x = 2^\n~~~')
    const line = vi.spyOn(s.doc, 'line')
    try {
      expect(codeReturn(s)?.changes?.insert).toBe('\n    ')
      expect(line.mock.calls.length).toBeLessThan(5)
      line.mockClear()
      const opener = s.update({ selection: { anchor: 5 } }).state
      expect(codeReturn(opener)?.changes?.insert).toBe('\n')
      expect(line.mock.calls.length).toBeLessThan(5)
    } finally {
      line.mockRestore()
    }
  })

  it('inserts the indent unit at the cursor on Tab', () => {
    expect(run('```\na^b\n```', codeTab)).toBe('```\na  ^b\n```')
    expect(run('```^\n```', codeTab)).toBeNull()
  })
})

describe('a block split by a fold or a line gap', () => {
  const lineDecos = (doc: string, ranges: { from: number; to: number }[]) => {
    const found: number[] = []
    for (let c = blockDecorations(state(doc), ranges).iter(); c.value; c.next())
      if (c.from === c.to && c.value.spec.class?.includes('cm-codeblock')) found.push(c.from)
    return found
  }

  it('decorates each line once when two visible ranges share the block', () => {
    const doc = 'a\n\n```js\nx\ny\n```\n\nb'
    // Folded: the view shows up to the end of the opening line, then from the block's end.
    const fold = [
      { from: 0, to: 8 },
      { from: 16, to: doc.length },
    ]
    expect(lineDecos(doc, fold)).toEqual([3, 13])
    expect(lineDecos(doc, [{ from: 0, to: doc.length }])).toEqual([3, 9, 11, 13])
  })

  it('decorates only the shown lines of a long block, with its own first and last', () => {
    const doc = `\`\`\`\n${Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n')}\n\`\`\``
    const s = state(doc)
    const shown = { from: s.doc.line(500).from, to: s.doc.line(502).to }
    const classes: string[] = []
    for (let c = blockDecorations(s, [shown]).iter(); c.value; c.next())
      if (c.from === c.to) classes.push(`${s.doc.lineAt(c.from).number} ${c.value.spec.class}`)
    expect(classes).toEqual(['500 cm-codeblock', '501 cm-codeblock', '502 cm-codeblock'])
    const end = { from: s.doc.line(1002).from, to: s.doc.length }
    const last: string[] = []
    for (let c = blockDecorations(s, [end]).iter(); c.value; c.next())
      if (c.from === c.to) last.push(c.value.spec.class as string)
    expect(last).toEqual(['cm-codeblock cm-codeblock-last cm-codeblock-closing'])
  })
})

describe('Return and Tab in the prefix of a nested block line', () => {
  const run = (marked: string, command: typeof codeReturn) => {
    const s = state(marked)
    return command(s)
  }

  it('leave the default command to a caret left of the quote marker or the item indent', () => {
    expect(run('> ```\n^> foo\n> ```', codeReturn)).toBeNull()
    expect(run('> ```\n^> foo\n> ```', codeTab)).toBeNull()
    expect(run('> ```\n>^ foo\n> ```', codeReturn)).toBeNull()
    expect(run('- a\n  ```\n^  npm i\n  ```', codeReturn)).toBeNull()
    expect(run('- a\n  ```\n ^ npm i\n  ```', codeTab)).toBeNull()
  })

  it('still work from the first column of the block text', () => {
    const s = state('> ```\n> ^foo\n> ```')
    expect(show(s.update(codeReturn(s)!).state)).toBe('> ```\n> \n> ^foo\n> ```')
    const t = state('> ```\n> ^foo\n> ```')
    expect(show(t.update(codeTab(t)!).state)).toBe('> ```\n>   ^foo\n> ```')
  })
})

describe('the copy button', () => {
  const copyWidget = (marked: string) => {
    const base = state(marked)
    const focused = EditorState.create({
      doc: base.doc,
      selection: base.selection,
      extensions: [noteMarkdown, toolbarStateExtension],
    })
    ensureSyntaxTree(focused, focused.doc.length, 5000)
    const ready = focused.update({ effects: setToolbarFocus.of(true) }).state
    const found = blockDecorations(ready, [{ from: 0, to: ready.doc.length }]).iter()
    for (; found.value; found.next())
      if (found.value.spec.widget) return found.value.spec.widget as { eq(other: unknown): boolean }
    throw new Error('no copy button')
  }

  it('is drawn again when the icon style changes', () => {
    look.iconStyle = 'sfSymbols'
    const before = copyWidget('```js\n^x\n```')
    expect(before.eq(copyWidget('```js\n^x\n```'))).toBe(true)
    look.iconStyle = 'lucide'
    expect(before.eq(copyWidget('```js\n^x\n```'))).toBe(false)
    look.iconStyle = 'sfSymbols'
  })
})
