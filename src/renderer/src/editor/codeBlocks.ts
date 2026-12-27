// Fenced code blocks: every line of a block, fences included, sits in one box (a line decoration);
// an unclosed fence boxes the rest of the note, as the parser reads it. While the selection is in a
// block outside a quote or alert, its tools copy code or change the language. A completion
// after an opening fence's backticks lists the fence languages by alias.
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { startCompletion } from '@codemirror/autocomplete'
import { isolateHistory } from '@codemirror/commands'
import { indentUnit, syntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Prec, RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { clamp } from '../../../core/clamp'
import { fenceLanguageWord } from '../../../core/codeMeta'
import { fuzzyRank } from '../../../core/fuzzy'
import { writeClipboardText } from '../clipboard'
import { sentences, t } from '../i18n'
import { editorComposes } from '../ime'
import { editorSettings, subscribeEditorSettings } from '../editorSettings'
import { iconElement } from '../icons/Icon'
import { blockUnit, codeStyle, nextLine } from './codeIndent'
import { languageForCode } from './codeLanguage'
import { context, emptyCodeBody, noteFenceAt, TOOLBAR_PARSE_MS } from './formatContext'
import { barsMayShow } from './barRules'
import { BOX_INSET, BOX_MARGIN, BOX_PAD } from './boxes'
import { buttonIn, motionKeyframes } from './motion'
import { withLook } from './popupLook'
import { toolbarStateExtension } from './toolbarState'

/**
 * A line of a fenced block: where it starts, whether it is the box's top or
 * bottom line, and whether it is the closing fence (an unclosed block's last
 * line is code).
 */
export interface CodeBlockLine {
  from: number
  first: boolean
  last: boolean
  closing: boolean
}

function fencedBlocks(state: EditorState, from: number, to: number): SyntaxNode[] {
  const blocks: SyntaxNode[] = []
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      // A paragraph holds no block: its inline nodes need no visit.
      if (node.name === 'Paragraph') return false
      if (node.name !== 'FencedCode') return undefined
      blocks.push(node.node)
      return false
    },
  })
  return blocks
}

/**
 * The lines of a block, from its opening fence's line to its closing fence's
 * (or its last), and whether that last line is a closing fence.
 */
function blockLines(
  state: EditorState,
  block: SyntaxNode,
): { first: number; last: number; closed: boolean } {
  const { doc } = state
  const first = doc.lineAt(block.from).number
  const last = doc.lineAt(block.to).number
  const fences = block.getChildren('CodeMark')
  const close = fences.length > 1 ? fences.at(-1) : undefined
  return { first, last, closed: close !== undefined && doc.lineAt(close.from).number === last }
}

export function codeBlockLines(
  state: EditorState,
  from = 0,
  to = state.doc.length,
): CodeBlockLine[] {
  const out: CodeBlockLine[] = []
  for (const block of fencedBlocks(state, from, to)) {
    const { first, last, closed } = blockLines(state, block)
    for (let n = first; n <= last; n++) {
      const line = { first: n === first, last: n === last }
      out.push({ from: state.doc.line(n).from, ...line, closing: line.last && closed })
    }
  }
  return out
}

export function blockAt(state: EditorState, pos: number): SyntaxNode | null {
  const tree = syntaxTree(state)
  return noteFenceAt(tree, pos, -1) ?? noteFenceAt(tree, pos, 1)
}

/** Whether a block is inside a quote (an alert is one): it shows no copy button there. */
function inQuote(block: SyntaxNode): boolean {
  for (let node = block.parent; node; node = node.parent)
    if (node.name === 'Blockquote') return true
  return false
}

/**
 * The code of a block, without its fences: the lines between them, each
 * without the indentation the opening fence has (a block in a list item).
 */
export function copyText(state: EditorState, block: SyntaxNode): string {
  const { doc } = state
  const marks = block.getChildren('CodeMark')
  const open = marks[0]
  if (!open) return ''
  const openLine = doc.lineAt(open.from)
  const close = marks.length > 1 ? marks.at(-1) : undefined
  const lastLine = close ? doc.lineAt(close.from).number - 1 : doc.lineAt(block.to).number
  const indent = open.from - openLine.from
  const lines: string[] = []
  for (let n = openLine.number + 1; n <= lastLine; n++) {
    const text = doc.line(n).text
    let cut = 0
    while (cut < indent && (text[cut] === ' ' || text[cut] === '\t')) cut++
    lines.push(text.slice(cut))
  }
  return lines.join('\n')
}

const lineDeco = (line: CodeBlockLine) =>
  Decoration.line({
    class: [
      'cm-codeblock',
      line.first ? 'cm-codeblock-first' : '',
      line.last ? 'cm-codeblock-last' : '',
      // Its box sits closer to it (see the theme).
      line.closing ? 'cm-codeblock-closing' : '',
    ]
      .filter(Boolean)
      .join(' '),
  })
const fenceMark = Decoration.mark({ class: 'cm-codeblock-fence' })
const infoMark = Decoration.mark({ class: 'cm-codeblock-info' })

const COPIED_MS = 1000

class CodeActions extends WidgetType {
  constructor(
    readonly block: number,
    readonly iconStyle: string,
    readonly readOnly: boolean,
  ) {
    super()
  }

  override eq(other: CodeActions): boolean {
    return (
      other.block === this.block &&
      other.iconStyle === this.iconStyle &&
      other.readOnly === this.readOnly
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const tools = document.createElement('span')
    tools.contentEditable = 'false'
    tools.className = 'cm-codeblock-actions'
    // The click keeps the editor's selection and focus.
    tools.addEventListener('mousedown', (event) => event.preventDefault())
    const target = () => codeTarget(view.state, view.posAtDOM(tools))
    if (!this.readOnly) {
      const language = document.createElement('button')
      language.type = 'button'
      language.title = t('editor.codeLanguage')
      language.setAttribute('aria-label', language.title)
      language.setAttribute('aria-haspopup', 'dialog')
      language.append(iconElement('format.code', 16))
      language.addEventListener('click', () => {
        const at = target()
        if (at) void chooseCodeLanguage(view, at)
      })
      tools.append(language)
    }
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cm-codeblock-copy'
    button.setAttribute('aria-live', 'polite')
    tools.append(button)
    let attempt = 0
    const show = (state: 'idle' | 'copied' | 'failed') => {
      button.replaceChildren(
        iconElement(
          state === 'copied' ? 'check' : state === 'failed' ? 'code.copyFailed' : 'code.copyBlock',
          16,
        ),
      )
      button.dataset['state'] = state
      const label = t('editor.copyCodeBlock')
      button.title =
        state === 'idle'
          ? label
          : t(state === 'copied' ? 'preview.codeCopied' : 'preview.codeCopyFailed')
      button.setAttribute('aria-label', state === 'idle' ? label : sentences([label, button.title]))
    }
    show('idle')
    button.addEventListener('click', () => {
      const at = target()
      if (!at) return
      const text = codeForTarget(view.state, at)
      const mine = ++attempt
      const feedback = (state: 'copied' | 'failed') => {
        if (mine !== attempt || !button.isConnected) return
        show(state)
        setTimeout(() => {
          if (mine === attempt && button.isConnected) show('idle')
        }, COPIED_MS)
      }
      if (!text) return feedback('failed')
      writeClipboardText(text).then(
        () => feedback('copied'),
        () => {
          console.warn('W_CODE_COPY_FAILED')
          feedback('failed')
        },
      )
    })
    return tools
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/**
 * The block whose copy button shows: the one the selection is in (the main
 * range's both ends inside it), while the floating bars may show (barRules.ts).
 */
export function copyBlock(state: EditorState): SyntaxNode | null {
  if (!barsMayShow(state)) return null
  const { main } = state.selection
  const block = blockAt(state, main.head)
  if (!block || inQuote(block)) return null
  if (main.from < block.from || main.to > block.to) return null
  return block
}

/**
 * The decorations of the lines of blocks in `ranges` (the view's visible
 * ranges), and no others, so a long block costs only its shown lines. A fold
 * or a line gap splits the ranges around a block, so two can share a line:
 * each line is decorated once.
 */
export function blockDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const active = copyBlock(state)
  let done = 0
  for (const { from, to } of ranges) {
    const shownFirst = state.doc.lineAt(from).number
    const shownLast = state.doc.lineAt(to).number
    for (const block of fencedBlocks(state, from, to)) {
      const { first, last, closed } = blockLines(state, block)
      const marks: { from: number; to: number; deco: Decoration }[] = []
      for (const mark of block.getChildren('CodeMark'))
        marks.push({ from: mark.from, to: mark.to, deco: fenceMark })
      const info = block.getChild('CodeInfo')
      if (info) marks.push({ from: info.from, to: info.to, deco: infoMark })
      marks.sort((a, b) => a.from - b.from)
      const end = Math.min(last, shownLast)
      for (let n = Math.max(first, shownFirst, done + 1); n <= end; n++) {
        done = n
        const line = state.doc.line(n)
        builder.add(
          line.from,
          line.from,
          lineDeco({
            from: line.from,
            first: n === first,
            last: n === last,
            closing: n === last && closed,
          }),
        )
        for (const m of marks)
          if (m.from >= line.from && m.to <= line.to) builder.add(m.from, m.to, m.deco)
        if (n === first && active?.from === block.from)
          builder.add(
            line.to,
            line.to,
            Decoration.widget({
              widget: new CodeActions(block.from, editorSettings().iconStyle, state.readOnly),
              side: 1,
            }),
          )
      }
    }
  }
  return builder.finish()
}

function decorations(view: EditorView): DecorationSet {
  return blockDecorations(view.state, view.visibleRanges)
}

const boxes = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    iconStyle = editorSettings().iconStyle
    stop: () => void
    constructor(view: EditorView) {
      this.decorations = decorations(view)
      this.stop = subscribeEditorSettings(() => {
        if (editorSettings().iconStyle !== this.iconStyle) view.dispatch({})
      })
    }
    destroy() {
      this.stop()
    }
    update(update: ViewUpdate) {
      const iconStyle = editorSettings().iconStyle
      const restyled = iconStyle !== this.iconStyle
      this.iconStyle = iconStyle
      if (
        restyled ||
        update.state.readOnly !== update.startState.readOnly ||
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        barsMayShow(update.state) !== barsMayShow(update.startState) ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      )
        this.decorations = decorations(update.view)
    }
  },
  { decorations: (v) => v.decorations },
)

export interface FenceLanguage {
  alias: string
  name: string
}

/** Every alias `@codemirror/language-data` knows (the lower-case name is one), A to Z. */
const FENCE_LANGUAGES: readonly FenceLanguage[] = (() => {
  const seen = new Set<string>()
  const out: FenceLanguage[] = []
  for (const language of languages) {
    for (const alias of [language.name.toLowerCase(), ...language.alias]) {
      if (seen.has(alias) || /\s/.test(alias)) continue
      seen.add(alias)
      out.push({ alias, name: language.name })
    }
  }
  for (const alias of ['py', 'rs', 'kt', 'cs']) {
    if (seen.has(alias)) continue
    const match = languageForCode(alias)
    if (match) out.push({ alias, name: match.name })
  }
  return out.sort((a, b) => (a.alias < b.alias ? -1 : a.alias > b.alias ? 1 : 0))
})()

/** The languages a query matches, best first (fuzzy, as the palette ranks), with the matched letters. */
export function languageOptions(query: string): (FenceLanguage & { ranges: [number, number][] })[] {
  return fuzzyRank(query, FENCE_LANGUAGES, (l) => l.alias).map(({ item, ranges }) => ({
    ...item,
    ranges,
  }))
}

export interface FenceInfo {
  fence: string
  from: number
  to: number
}

function languageSlot(state: EditorState, block: SyntaxNode): FenceInfo | null {
  const open = block.firstChild
  if (open?.name !== 'CodeMark' || open.from !== block.from) return null
  const rest = state.sliceDoc(open.to, state.doc.lineAt(open.from).to)
  const word = fenceLanguageWord(rest)
  const from = open.to + (word || rest.trimStart().startsWith(':') ? rest.search(/\S/) : 0)
  return { fence: state.sliceDoc(open.from, open.to), from, to: from + word.length }
}

/** One cursor in the language word. A title, filename or metadata pair is never part of it. */
export function fenceInfoAt(state: EditorState): FenceInfo | null {
  const { ranges, main } = state.selection
  if (ranges.length > 1 || !main.empty || !context(state, TOOLBAR_PARSE_MS)) return null
  const pos = main.head
  const block = blockAt(state, pos)
  if (!block || pos > state.doc.lineAt(block.from).to) return null
  const slot = languageSlot(state, block)
  return slot && pos >= slot.from && pos <= slot.to ? slot : null
}

function replaceLanguage(state: EditorState, info: FenceInfo, alias: string) {
  const { from, to } = info
  const right = state.sliceDoc(to, to + 1)
  // When a metadata pair immediately follows the fence, separate it from the new language.
  const insert = from === to && alias && right && !/[\s:]/.test(right) ? alias + ' ' : alias
  return { from, to, insert }
}

/** The native menu may stay cached for the window's lifetime. Never keep a note alive through it. */
export interface CodeTarget {
  doc: WeakRef<EditorState['doc']>
  at: number
  readOnly: boolean
}

export function codeTarget(state: EditorState, pos: number): CodeTarget | undefined {
  const block = blockAt(state, pos)
  if (!block || inQuote(block)) return undefined
  return { doc: new WeakRef(state.doc), at: block.from, readOnly: state.readOnly }
}

function targetBlock(state: EditorState, target: CodeTarget) {
  if (target.doc.deref() !== state.doc) return null
  const block = blockAt(state, target.at)
  return block?.from === target.at ? block : null
}

export function codeForTarget(state: EditorState, target: CodeTarget) {
  const block = targetBlock(state, target)
  return block ? copyText(state, block) : null
}

function editableSlot(view: EditorView, target: CodeTarget) {
  if (target.readOnly || view.state.readOnly || editorComposes(view)) return null
  const block = targetBlock(view.state, target)
  return block ? languageSlot(view.state, block) : null
}

export function setCodeLanguage(view: EditorView, target: CodeTarget, alias: string) {
  const slot = editableSlot(view, target)
  if (!slot || (alias !== '' && !FENCE_LANGUAGES.some((language) => language.alias === alias)))
    return false
  // Let the change map the editor's selection, even when the point of the menu was elsewhere.
  view.dispatch({
    changes: replaceLanguage(view.state, slot, alias),
    annotations: isolateHistory.of('full'),
    userEvent: 'input.complete',
  })
  return true
}

const choosing = new WeakSet<EditorView>()

export async function chooseCodeLanguage(view: EditorView, target: CodeTarget) {
  if (choosing.has(view) || !editableSlot(view, target)) return
  choosing.add(view)
  try {
    const { openCodeLanguageDialog } = await import('./CodeLanguageDialog')
    const slot = editableSlot(view, target)
    if (!slot || !view.dom.isConnected) return
    await openCodeLanguageDialog(
      view.state.sliceDoc(slot.from, slot.to),
      (alias) => view.dom.isConnected && setCodeLanguage(view, target, alias),
    )
    if (view.dom.isConnected) view.focus()
  } catch {
    console.warn('W_CODE_LANGUAGE_PICKER_FAILED')
  } finally {
    choosing.delete(view)
  }
}

/**
 * The fence language completion: on an opening fence line, when asked for
 * (Code Block opens it) or once a letter of the language is typed; a fence
 * typed by hand opens nothing on its own.
 */
export function languageSource(cx: CompletionContext): CompletionResult | null {
  if (cx.view?.composing || cx.state.readOnly) return null
  const info = fenceInfoAt(cx.state)
  if (!info) return null
  const query = cx.state.sliceDoc(info.from, cx.pos)
  if (!cx.explicit && query === '') return null
  const matches = languageOptions(query)
  if (matches.length === 0) return null
  const matched = new Map<Completion, readonly number[]>()
  const options = matches.map((language): Completion => {
    const option: Completion = withLook(
      {
        label: language.alias,
        displayLabel: `${info.fence}${language.alias}`,
        detail: language.name,
        apply: (view, _c, from) => {
          if (view.composing || view.state.readOnly || view.state.doc !== cx.state.doc) return
          const now = fenceInfoAt(view.state)
          if (!now || now.from !== from) return
          view.dispatch({
            changes: replaceLanguage(view.state, now, language.alias),
            selection: { anchor: from + language.alias.length },
            userEvent: 'input.complete',
          })
        },
      },
      { list: 'language' },
    )
    matched.set(
      option,
      language.ranges.flatMap(([a, b]) => [a + info.fence.length, b + info.fence.length]),
    )
    return option
  })
  return {
    from: info.from,
    to: info.to,
    options,
    filter: false,
    getMatch: (c) => matched.get(c) ?? [],
    update: (_current, _from, _to, next) => languageSource(next),
  }
}

/** Opens the language list when the cursor is right after an opening fence (a new block). */
export function openLanguageList(view: EditorView): void {
  if (fenceInfoAt(view.state)) startCompletion(view)
}

/** Where the cursor is in a block's text, with what Return and Tab need of the block. */
interface BlockText {
  block: SyntaxNode
  pos: number
  /** The block's container prefix (a quote's markers, a list item's indent) as spaces and `>`. */
  prefix: string
  body: boolean
  info: string
  first: number
  current: number
  last: number
}

function inBlockText(state: EditorState): BlockText | null {
  if (state.readOnly) return null
  const { ranges, main } = state.selection
  if (ranges.length > 1 || !main.empty) return null
  const block = blockAt(state, main.head)
  const open = block?.firstChild
  if (!block || open?.name !== 'CodeMark' || open.from !== block.from || main.head < open.to)
    return null
  const { doc } = state
  const line = doc.lineAt(main.head)
  const end = block.lastChild
  const closed = end?.name === 'CodeMark' && end.from !== open.from
  const last = doc.lineAt(block.to).number - (closed ? 1 : 0)
  if (line.number > last) return null
  const openLine = doc.lineAt(open.from)
  const prefix = openLine.text.slice(0, open.from - openLine.from).replace(/[^>\s]/g, ' ')
  const body = line.number > openLine.number
  // Left of a body line's container prefix, the default command applies: the
  // caret is outside the block's text.
  if (body && main.head - line.from < prefix.length) return null
  const info = state.sliceDoc(open.to, openLine.to)
  return {
    block,
    pos: main.head,
    prefix,
    body,
    info,
    first: openLine.number + 1,
    current: line.number,
    last,
  }
}

// Keep Enter and Tab bounded in a long pasted file. Sample its start and the lines around the
// caret. For short blocks the two windows cover every line without reading one twice.
const INDENT_WINDOW = 64
function blockIndentUnit(state: EditorState, at: BlockText, style = codeStyle(at.info)): string {
  const lines: string[] = []
  const firstEnd = Math.min(at.first + INDENT_WINDOW, at.last + 1)
  const lastStart = at.last + 1 - INDENT_WINDOW
  const near =
    lastStart <= firstEnd ? firstEnd : clamp(at.current - INDENT_WINDOW / 2, firstEnd, lastStart)
  const read = (n: number) => lines.push(state.doc.line(n).text.slice(at.prefix.length))
  for (let n = at.first; n < firstEnd; n++) read(n)
  for (let n = near; n <= at.last && n < near + INDENT_WINDOW; n++) read(n)
  return blockUnit(lines) ?? style.unit ?? state.facet(indentUnit)
}

/**
 * Return in a block: a new line with the block's container prefix (a quote's
 * or a list item's) and the indent the block's language gives it (see
 * codeIndent.ts): the line's own, a level in after what opens one, a level
 * out after what ends one. Between a pair (brackets, tags) the closing one
 * goes to a line of its own at the line's indent.
 */
export function codeReturn(state: EditorState) {
  const at = inBlockText(state)
  if (!at) return null
  const blank = !at.body && emptyCodeBody(state, at.block)
  if (blank) return { selection: { anchor: blank.to }, scrollIntoView: true, userEvent: 'select' }
  const line = state.doc.lineAt(at.pos)
  const before = line.text.slice(at.prefix.length, at.pos - line.from)
  const after = line.text.slice(at.pos - line.from)
  const style = codeStyle(at.info)
  const { indent, closing } = at.body
    ? nextLine(style, () => blockIndentUnit(state, at, style), before, after)
    : { indent: '' }
  // Spaces typed at the end of a line that opens a level go.
  const typed = at.body && indent.length > /^[ \t]*/.exec(before)![0].length
  const from = typed ? line.from + at.prefix.length + before.trimEnd().length : at.pos
  const inner = `\n${at.prefix}${indent}`
  const own = /^[ \t]*/.exec(before)![0]
  const insert = closing ? `${inner}\n${at.prefix}${own}` : inner
  return {
    changes: { from: Math.min(from, at.pos), to: at.pos, insert },
    selection: { anchor: Math.min(from, at.pos) + inner.length },
    scrollIntoView: true,
    userEvent: 'input',
  }
}

export function codeTab(state: EditorState) {
  const at = inBlockText(state)
  if (!at?.body) return null
  const insert = blockIndentUnit(state, at)
  return {
    changes: { from: at.pos, to: at.pos, insert },
    selection: { anchor: at.pos + insert.length },
    scrollIntoView: true,
    userEvent: 'input',
  }
}

const typingKeys = Prec.highest(
  keymap.of([
    {
      key: 'Enter',
      run: (view) => {
        const tr = codeReturn(view.state)
        if (tr) view.dispatch(tr)
        return tr !== null
      },
    },
    {
      key: 'Tab',
      run: (view) => {
        const tr = codeTab(view.state)
        if (tr) view.dispatch(tr)
        return tr !== null
      },
    },
  ]),
)

const theme = EditorView.theme({
  ...motionKeyframes,
  '.cm-line.cm-codeblock': {
    position: 'relative',
    zIndex: '0',
    // Inside the box, past the column its edge shares with the prose.
    paddingLeft: `calc(${BOX_PAD} + ${BOX_INSET})`,
    paddingRight: `calc(${BOX_PAD} + ${BOX_INSET})`,
    fontFamily: 'var(--code-font-family, var(--font-family-mono))',
  },
  // The box is drawn behind the text, inset by the margin on the outer lines.
  // Its sides are the note's column (the line's padding): the prose lines up
  // with the box, and the text above sits further in.
  '.cm-line.cm-codeblock::before': {
    content: '""',
    position: 'absolute',
    inset: `0 ${BOX_PAD}`,
    zIndex: '-1',
    pointerEvents: 'none',
    background: 'var(--color-code-block-bg)',
  },
  // Every line keeps the editor's rhythm, so line numbers stay evenly spaced: the box reaches past
  // its outer lines instead of padding them. Above the lines under it: the copy button reaches down over them.
  '.cm-line.cm-codeblock-first': {
    zIndex: '1',
    paddingRight: `calc(${BOX_PAD} + var(--size-segment-height) * 2 + var(--space-5))`,
  },
  '.cm-line.cm-codeblock-first::before': {
    top: `calc(-1 * ${BOX_MARGIN})`,
    borderTopLeftRadius: 'var(--radius-list-row)',
    borderTopRightRadius: 'var(--radius-list-row)',
  },
  '.cm-line.cm-codeblock-last::before': {
    bottom: `calc(-1 * ${BOX_MARGIN})`,
    borderBottomLeftRadius: 'var(--radius-list-row)',
    borderBottomRightRadius: 'var(--radius-list-row)',
  },
  // The active line's tint follows the block's shape. On the line itself it
  // squares off the box's rounded corners and fills the box's margins at the
  // block's ends, where the line reaches past the box.
  '.cm-line.cm-codeblock.cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-line.cm-codeblock.cm-activeLine::before': {
    background: `linear-gradient(var(--color-editor-active-line), var(--color-editor-active-line)), var(--color-code-block-bg)`,
  },
  // A selection has its own tint, and the selection is drawn behind the lines,
  // so the active line's would lie over it.
  '&:has(.cm-selectionBackground) .cm-line.cm-codeblock.cm-activeLine::before': {
    background: 'var(--color-code-block-bg)',
  },
  // An unfocused editor shows no active line (NoteEditor.tsx), so the box keeps its own tint.
  '&:not(.cm-focused) .cm-line.cm-codeblock.cm-activeLine::before': {
    background: 'var(--color-code-block-bg)',
  },
  '.cm-codeblock-fence, .cm-codeblock-fence *': { color: 'var(--color-syntax-markup)' },
  '.cm-codeblock-info, .cm-codeblock-info *': { color: 'var(--color-syntax-heading)' },
  '.cm-codeblock-actions': {
    position: 'absolute',
    // In the box's corner, as far from its top as from its side.
    top: `calc(var(--space-2) - ${BOX_MARGIN})`,
    right: `calc(${BOX_PAD} + var(--space-2))`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid var(--color-line-control)',
    borderRadius: 'var(--radius-card)',
    background: 'var(--color-fill-button)',
    animation: buttonIn,
  },
  '.cm-codeblock-actions button': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 'var(--size-segment-height)',
    height: 'var(--size-segment-height)',
    padding: '0',
    border: '0',
    borderRadius: 'var(--radius-control)',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    cursor: 'default',
    transition: 'color var(--motion-duration-color) var(--motion-easing-standard)',
  },
  '.cm-codeblock-actions button:hover': {
    color: 'var(--color-text-primary)',
    background: 'var(--color-fill-tool-hover)',
  },
  '.cm-codeblock-actions button:focus-visible': {
    outline: 'var(--size-focus-ring) solid var(--color-focus-ring)',
    outlineOffset: '0',
  },
  '.cm-codeblock-copy[data-state="failed"]': { color: 'var(--color-status-dropped)' },
  '.cm-codeblock-copy[data-state="copied"]': { color: 'var(--color-status-done)' },
  '.cm-codeblock-actions .icon': {
    display: 'inline-block',
    width: 'var(--size-icon-menu)',
    height: 'var(--size-icon-menu)',
    backgroundColor: 'currentColor',
    maskSize: 'contain',
    maskRepeat: 'no-repeat',
    maskPosition: 'center',
    WebkitMaskSize: 'contain',
    WebkitMaskRepeat: 'no-repeat',
    WebkitMaskPosition: 'center',
  },
  '.cm-codeblock-actions .icon-svg': { display: 'block', flexShrink: '0' },
})

export function codeBlocks(): Extension {
  return [toolbarStateExtension, boxes, typingKeys, theme]
}
