import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { isHtmlDocument } from '../../../core/htmlDocument'
import type { EditorHandle } from '../editor/handle'
import { WordGoalEditor } from './WordGoalEditor'
import { PropertyEditor } from './PropertyEditor'
import { createPortal } from 'react-dom'
import type { ReadingWidth } from '../../../core/editorSettings'
import { frontMatterEnd, frontMatterHead } from '../../../core/frontMatterHead'
import { noteReadingWidth } from '../../../core/readingWidth'
import type { NoteFacts } from '../../../core/noteFacts'
import { propertyCount } from '../../../core/preview/propertyCount'
import { errorCode } from '../../../core/errors'
import { titleWithKey } from '../commands/titles'
import type { Core } from '../core-client'
import { placeDropdown } from '../dropdownPlacement'
import { NOTES_LOADED } from '../externalChanges'
import { useNow } from '../useNow'
import { displayTitles } from '../headlines'
import { currentLocale, format, t } from '../i18n'
import type { FrontMatterChange } from '../preview/frontMatterApply'
import { previewNote, type PreviewNoteFields } from '../preview/Preview'
import { tallyNote } from '../noteTally'
import { useText, type TextStore } from '../textStore'
import { useMentionEdits } from './useMentionEdits'
import { useNoteInfoCommand } from './command'
import { sectionOpen, type NoteInfoData } from './infoCard'
import {
  NoteInfoCard,
  type Backlink,
  type NoteAiAccess,
  type SetNoteDates,
  type UnlinkedMention,
} from './NoteInfoCard'
import { summaryParts } from './summary'

/** Typing waits this long before the summary counts again. */
const FACTS_WAIT_MS = 300

function useNoteFacts(
  core: Core,
  markdown: string,
  fields: PreviewNoteFields | undefined,
  liveText?: TextStore,
) {
  const [facts, setFacts] = useState<NoteFacts & { characters: number }>()
  const counted = useRef(false)
  // The window passes the fields as a new object on every render: they are counted again only when they change.
  const fieldsKey = fields ? JSON.stringify(fields) : ''
  useEffect(() => {
    let current = true
    const note = fieldsKey ? previewNote(JSON.parse(fieldsKey) as PreviewNoteFields) : undefined
    let stopWaiting: (() => void) | undefined
    // A delayed frame can leave the summary behind the editor when the timer fires
    // or a worker answers. Check only then, so typing never forces an extra read per key.
    function currentOrWait() {
      if (!current) return false
      if (!liveText || liveText.get() === markdown) return true
      // Undo can restore the same text before the next frame. In that case React
      // sees no new snapshot and would never schedule a replacement count.
      const stop = liveText.subscribe(() => {
        stop()
        if (current && liveText.get() === markdown) timer = setTimeout(count, FACTS_WAIT_MS)
      })
      stopWaiting = stop
      return false
    }
    function count() {
      if (!currentOrWait()) return
      // The counts footer asks for the same tally, so the note crosses to the worker once (noteTally.ts).
      const head = frontMatterHead(markdown)
      Promise.all([
        tallyNote(core, markdown),
        head === null ? null : core.noteFrontMatter(head, note, t('note.untitled')),
      ]).then(
        ([tally, frontMatter]) => {
          counted.current = true
          if (!currentOrWait()) return
          setFacts({
            tasks: tally.tasks,
            words: tally.words,
            characters: tally.characters,
            frontMatter,
          })
        },
        (e: unknown) => console.warn('W_NOTE_FACTS_FAILED', errorCode(e)),
      )
    }
    let timer = setTimeout(count, counted.current ? FACTS_WAIT_MS : 0)
    return () => {
      current = false
      stopWaiting?.()
      clearTimeout(timer)
    }
  }, [core, markdown, fieldsKey, liveText])
  return facts
}

/** The notes that link to `noteId`, asked again when the library changes and through the `reload` it returns. */
function useBacklinks(core: Core, noteId: string, visible: boolean) {
  const [count, setCount] = useState(0)
  const loadedFor = useRef<string | null>(null)
  const [backlinks, setBacklinks] = useState<Backlink[]>()
  const [failed, setFailed] = useState(false)
  const reload = useRef(() => {})
  useEffect(() => {
    let current = true
    let asked = 0
    const load = () => {
      setFailed(false)
      loadedFor.current = null
      const mine = ++asked
      core
        .backlinks(noteId)
        .then(async (notes) => {
          if (!current || mine !== asked) return
          loadedFor.current = noteId
          setCount(notes.length)
          // The pill only needs the count. Fetching headlines can read many entire notes.
          if (!visible) return
          const names = await displayTitles((ids) => core.headlines(ids), notes)
          if (current && mine === asked) {
            setBacklinks(notes.map((n) => ({ id: n.id, name: names.get(n.id) ?? '' })))
          }
        })
        .catch((e: unknown) => {
          if (!current || mine !== asked) return
          console.warn('W_BACKLINKS_FAILED', noteId, errorCode(e))
          setFailed(true)
        })
    }
    reload.current = load
    if (visible || loadedFor.current !== noteId) load()
    window.addEventListener(NOTES_LOADED, load)
    return () => {
      current = false
      reload.current = () => {}
      window.removeEventListener(NOTES_LOADED, load)
    }
  }, [core, noteId, visible])
  return { count, backlinks, failed, reload: () => reload.current() }
}

/**
 * The notes that name `noteId` without linking to it. A full-text search, so it runs only while the
 * card is open: asked when it opens, again when the library changes, and dropped when it closes.
 */
function useMentions(core: Core, noteId: string, open: boolean) {
  const [mentions, setMentions] = useState<UnlinkedMention[]>()
  const [failed, setFailed] = useState(false)
  const reload = useRef(() => {})
  useEffect(() => {
    if (!open) return
    let current = true
    let asked = 0
    const load = () => {
      setFailed(false)
      const mine = ++asked
      core
        .mentions(noteId)
        .then(async (notes) => {
          if (!current || mine !== asked) return
          const names = await displayTitles((ids) => core.headlines(ids), notes)
          if (current && mine === asked) {
            setMentions(
              notes.map((n) => ({
                id: n.id,
                name: names.get(n.id) ?? '',
                excerpt: n.excerpt,
                check: n.check,
                highlight: n.highlight,
              })),
            )
          }
        })
        .catch((e: unknown) => {
          if (!current || mine !== asked) return
          console.warn('W_MENTIONS_FAILED', noteId, errorCode(e))
          setFailed(true)
        })
    }
    reload.current = load
    load()
    window.addEventListener(NOTES_LOADED, load)
    return () => {
      current = false
      reload.current = () => {}
      setMentions(undefined)
      window.removeEventListener(NOTES_LOADED, load)
    }
  }, [core, noteId, open])
  return {
    mentions,
    failed,
    reload: () => reload.current(),
    linked: (id: string) => {
      setMentions((before) => before?.filter((note) => note.id !== id))
      reload.current()
    },
  }
}

export interface NoteInfoSummaryProps {
  editor?: RefObject<EditorHandle | null> | undefined
  onShowInspectorInfo?: (() => void) | undefined
  inline?: boolean
  inspectorPanel?: HTMLElement | null
  /** Visited inspector tabs stay mounted when hidden. */
  inspectorInfoVisible?: boolean
  core: Core
  info: NoteInfoData
  markdown: string
  /** The note's own fields, so its front matter shows what differs from them. */
  note?: PreviewNoteFields | undefined
  onOpenNote: (id: string) => void
  onSetDates?: SetNoteDates | undefined
  onApplyFrontMatter?: ((change: FrontMatterChange) => void) | undefined
  /** Whether notes can be changed, so a mention can be made a link. */
  canLinkMentions?: boolean | undefined
  aiAccess?: NoteAiAccess | undefined
}

/**
 * The summary at the end of the note's pill row, and the Note Info card it opens (View > Note Info
 * opens and closes it too). The card takes the keyboard as it opens and gives it back as it closes.
 */
export function NoteInfoSummary(props: NoteInfoSummaryProps & { liveText?: TextStore }) {
  const { core, info, markdown, note } = props
  const [open, setOpen] = useState(false)
  // The inspector shows the card now: an open popover would come back once the inspector goes.
  if (open && props.inspectorPanel) setOpen(false)
  const button = useRef<HTMLButtonElement>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const facts = useNoteFacts(core, markdown, note, props.liveText)
  const visible =
    open || (props.inspectorInfoVisible !== false && !!(props.inspectorPanel || props.inline))
  const { count, backlinks, reload, failed } = useBacklinks(core, info.noteId, visible)
  const [expanded, setExpanded] = useState(() => sectionOpen('mentions'))
  const mentions = useMentions(core, info.noteId, visible && expanded)
  const edits = useMentionEdits(core, info.noteId, mentions.mentions, (linked) => {
    if (linked) mentions.linked(linked)
    else mentions.reload()
    reload()
  })
  const now = useNow()

  const show = (next: boolean) => {
    if (!next && anchor.current?.contains(document.activeElement)) button.current?.focus()
    setOpen(next)
  }
  const close = () => show(false)
  const toggle = () => (props.onShowInspectorInfo ? props.onShowInspectorInfo() : show(!open))
  useNoteInfoCommand(toggle)

  useLayoutEffect(() => {
    if (!open) return
    const panel = anchor.current?.querySelector<HTMLElement>(
      ':scope > .note-info-card:not([data-closing])',
    )
    const from = button.current
    if (!panel || !from) return
    const css = getComputedStyle(panel)
    const px = (name: string) => Number.parseFloat(css.getPropertyValue(name)) || 0
    const box = from.getBoundingClientRect()
    const place = placeDropdown(
      box,
      { width: panel.offsetWidth, height: panel.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      { gap: px('--space-3'), margin: px('--size-popover-margin') },
    )
    panel.dataset['side'] = place.side
    panel.style.left = `${place.shift}px`
    panel.style.setProperty('--note-info-room', `${place.room}px`)
    panel.focus()
  }, [open])

  const locale = currentLocale()
  const summary = facts
    ? summaryParts(
        {
          tasks: facts.tasks,
          properties: propertyCount(facts.frontMatter),
          backlinks: count,
          words: facts.words,
          updatedAt: info.updatedAt,
          html: isHtmlDocument(markdown),
        },
        locale,
        now,
      )
    : null
  const widthOverride = noteReadingWidth(markdown)
  const setReadingWidth =
    props.editor && !isHtmlDocument(markdown)
      ? async (width: ReadingWidth | null) => {
          const handle = props.editor?.current
          if (handle?.noteId !== info.noteId) return false
          const expected = markdown.slice(0, frontMatterEnd(markdown))
          const { withNoteReadingWidth } = await import('../../../core/readingWidthWrite')
          if (props.editor?.current !== handle || handle.noteId !== info.noteId) return false
          const next = withNoteReadingWidth(expected, width)
          if (noteReadingWidth(next) !== (width ?? undefined)) return false
          return next === expected || !!handle.replacePrefix?.(expected, next)
        }
      : undefined
  const card = (
    <NoteInfoCard
      info={info}
      facts={facts}
      backlinks={backlinks}
      mentions={mentions.mentions}
      onOpenNote={props.onOpenNote}
      retryBacklinks={failed ? reload : undefined}
      retryMentions={mentions.failed ? mentions.reload : undefined}
      onExpandMentions={setExpanded}
      linking={edits.linking}
      linkFailed={edits.linkFailed}
      mentionNotice={props.canLinkMentions ? edits.notice : null}
      onLinkMention={props.canLinkMentions ? edits.link : undefined}
      onSetDates={props.onSetDates}
      onApplyFrontMatter={props.onApplyFrontMatter}
      readingWidth={widthOverride}
      onSetReadingWidth={setReadingWidth}
      aiAccess={props.aiAccess}
      inline={props.inline || !!props.inspectorPanel}
      wordGoalEditor={
        props.editor && !isHtmlDocument(markdown) ? (
          <WordGoalEditor
            key={info.noteId}
            editor={props.editor}
            noteId={info.noteId}
            markdown={markdown}
            words={facts?.words}
          />
        ) : null
      }
      propertyEditor={
        props.editor && !isHtmlDocument(markdown) ? (
          <PropertyEditor
            key={info.noteId}
            markdown={markdown}
            editor={props.editor}
            noteId={info.noteId}
          />
        ) : null
      }
      characters={facts?.characters}
      onClose={close}
    />
  )

  if (props.inline) return card
  return (
    <span ref={anchor} className="note-info-anchor">
      <button
        ref={button}
        type="button"
        className="note-summary"
        title={titleWithKey('command.noteInfo', 'view.noteInfo')}
        aria-label={format(t('noteInfo.open'), { summary: summary?.text ?? '' })}
        aria-haspopup={props.onShowInspectorInfo ? undefined : 'dialog'}
        aria-expanded={props.onShowInspectorInfo ? undefined : open}
        data-pending={facts ? undefined : ''}
        onClick={toggle}
      >
        {summary?.details}
        <span className="note-summary-words">{summary?.words}</span>
        {summary?.suffix}
      </button>
      {props.inspectorPanel ? createPortal(card, props.inspectorPanel) : open ? card : null}
    </span>
  )
}

/** The summary of the note being typed: it follows the text store (textStore.ts), and nothing around it renders. */
export function LiveNoteInfoSummary({
  text,
  ...props
}: Omit<NoteInfoSummaryProps, 'markdown'> & { text: TextStore }) {
  return <NoteInfoSummary {...props} markdown={useText(text)} liveText={text} />
}
