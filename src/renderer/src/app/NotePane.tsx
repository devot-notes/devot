import type { LinkSource } from '../../../core/notes/types'
import { lazy, Suspense, useMemo, useState } from 'react'
import { McpNoteActivity } from './McpNoteActivity'
import { NoteTabBar } from './NoteTabBar'
import { NoteReference } from './NoteReference'
import type { NoteTabs } from './useNoteTabs'
import { Inspector } from '../outline/Inspector'
import { LazyHistory } from '../LazyHistory'
import { requestGraph } from '../graph/command'

const LocalGraphPanel = lazy(() =>
  import('../graph/LocalGraphPanel').then((m) => ({ default: m.LocalGraphPanel })),
)
const HtmlPage = lazy(() => import('../htmlPage/HtmlPage').then((m) => ({ default: m.HtmlPage })))
const BuiltInTemplate = lazy(() =>
  import('../BuiltInTemplates').then((m) => ({ default: m.BuiltInTemplate })),
)
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import type { TagRecord } from '../../../core'
import { findBookNode } from '../../../core/workspace'
import type { Suggester } from '../../../core/aiSuggest'
import { BookPicker } from '../BookPicker'
import { shortcutLabel } from '../commands/keys'
import { commandKeys } from '../commands/registry'
import { titleWithKey } from '../commands/titles'
import type { Core } from '../core-client'
import { LiveCountsFooter, type countsStore } from '../CountsFooter'
import type { AiEditStart } from '../editor/aiMenu'
import type { EditorHandle } from '../editor/handle'
import type { FindTarget } from '../find/target'
import type { useFind } from '../find/useFind'
import { displayTitle, useHeadlines, type HeadlineLoader } from '../headlines'
import type { useHistoryBar } from '../HistoryBar'
import { t } from '../i18n'
import { FocusToggle, useWritingTools } from './WritingTools'
import { ToolIcon } from '../icons/Icon'
import type { useImageMenu } from '../imageMenu'
import type { ViewedImage } from '../ImageViewer'
import { NoteTitle } from '../NoteTitle'
import { ModeControl, editorOnly, type Mode } from '../ModeControl'
import { shownMode } from '../viewModes'
import type { useNoteActions } from '../noteActions'
import type { ApplyRestore } from '../NoteEditor'
import { DeferredNoteEditor as NoteEditor } from './DeferredNoteEditor'
import type { NoteAiAccess } from '../noteInfo/NoteInfoCard'
import { LiveNoteInfoSummary } from '../noteInfo/NoteInfoSummary'
import { LivePreview } from '../preview/Preview'
import { useHtmlDocument } from '../htmlPage/useHtmlDocument'
import { useNoteReadingWidth } from '../readingWidth'
import { tagChanges, type FrontMatterChange } from '../preview/frontMatterApply'
import type { ScrollPane } from '../preview/scrollSync'
import { SelectionSummary } from '../SelectionSummary'
import { StatusPicker } from '../StatusPicker'
import { TagEditor } from '../TagEditor'
import type { textStore } from '../textStore'
import { TrashView } from '../TrashView'
import { track } from '../usage'
import type { useLastState } from '../useLastState'
import type { SearchResults } from '../useSearch'
import type { useBoardMoves } from './useBoardMoves'
import type { Confirm } from './useConfirm'
import type { LibraryChanges } from './useLibraryChanges'
import type { ViewState } from './useLibraryView'
import type { useNoteHeaderMenus } from './useNoteHeaderMenus'
import type { useNoteMaking } from './useNoteMaking'
import type { NoteOpening } from './useNoteOpening'
import { useHistoryMenu } from './useHistoryMenu'
import type { useOpenNote } from './useOpenNote'
import type { useOutline } from './useOutline'
import type { useTrash } from './useTrash'
import { EmptyNotePane } from './EmptyNotePane'

const NO_FOLDS: ReadonlySet<string> = new Set()

/** The open note's side of the window: its toolbar, header, editor, preview and outline, or what shows instead. */
export function NotePane({
  tabs,
  onOpenSource,
  core,
  editing,
  selected,
  mode,
  setMode,
  focus,
  toggleFocus,
  results,
  view,
  open,
  opening,
  rename,
  making,
  libraryChanges,
  board,
  trashActions,
  setConfirm,
  noteActions,
  headerMenus,
  outline,
  lastState,
  find,
  historyBar,
  authorshipNotice,
  quickTagNote,
  setQuickTagNote,
  titleRef,
  tagInputRef,
  panesRef,
  editorRef,
  setEditorHandle,
  restoreRef,
  openText,
  countsShown,
  editorCounts,
  previewPane,
  setEditorPane,
  setPreviewPane,
  setEditorFind,
  setPreviewFind,
  showImageMenu,
  setViewing,
  setAiEditing,
  suggester,
  setSuggestNotice,
  setImageNotice,
  setChangeNotice,
  tags,
  loadHeadlines,
  openPalette,
}: {
  tabs: NoteTabs
  onOpenSource: (source: LinkSource) => void
  core: Core | undefined
  editing: boolean
  selected: string | undefined
  mode: Mode
  setMode: (mode: Mode) => void
  focus: boolean
  toggleFocus: () => void
  results: SearchResults | undefined
  view: ViewState
  open: ReturnType<typeof useOpenNote>
  opening: NoteOpening
  rename: (next: string) => void
  making: ReturnType<typeof useNoteMaking>
  libraryChanges: LibraryChanges
  board: ReturnType<typeof useBoardMoves>
  trashActions: ReturnType<typeof useTrash>
  setConfirm: (confirm: Confirm) => void
  noteActions: ReturnType<typeof useNoteActions>
  headerMenus: ReturnType<typeof useNoteHeaderMenus>
  outline: ReturnType<typeof useOutline>
  lastState: ReturnType<typeof useLastState>
  find: ReturnType<typeof useFind>
  historyBar: ReturnType<typeof useHistoryBar>
  authorshipNotice: ReactNode
  quickTagNote: string | undefined
  setQuickTagNote: Dispatch<SetStateAction<string | undefined>>
  titleRef: RefObject<HTMLTextAreaElement | null>
  tagInputRef: RefObject<HTMLInputElement | null>
  panesRef: RefObject<HTMLDivElement | null>
  editorRef: RefObject<EditorHandle | null>
  setEditorHandle: Dispatch<SetStateAction<EditorHandle | null>>
  restoreRef: RefObject<ApplyRestore | null>
  openText: ReturnType<typeof textStore>
  countsShown: boolean
  editorCounts: ReturnType<typeof countsStore>
  previewPane: ScrollPane | null
  setEditorPane: (pane: ScrollPane | null) => void
  setPreviewPane: (pane: ScrollPane | null) => void
  setEditorFind: (target: FindTarget | null) => void
  setPreviewFind: (target: FindTarget | null) => void
  showImageMenu: ReturnType<typeof useImageMenu>
  setViewing: (image: ViewedImage | null) => void
  setAiEditing: (editing: { noteId: string; start: AiEditStart }) => void
  suggester: Suggester | undefined
  setSuggestNotice: (code: string | undefined) => void
  setImageNotice: (codes: string[] | undefined) => void
  setChangeNotice: (code: string | undefined) => void
  tags: TagRecord[]
  loadHeadlines: HeadlineLoader | undefined
  openPalette: () => void
}) {
  const [infoPanel, setInfoPanel] = useState<HTMLDivElement | null>(null)
  const { inTrash, multiIds, selectedNotes, inTemplates, selectedIsTemplate, tree } = view
  const { selectedNote, activeFilter, sidebarTagged, searching } = view
  const historyButton = useHistoryMenu(open, loadHeadlines)
  const { backAt, forwardAt, step, editNote, takesKeyboard, closeUnopenable, select } = open
  const { title, switching, takePreopened, setEditorLoading } = opening
  const untitled = useMemo(
    () => (selectedNote && title === '' ? [selectedNote] : []),
    [selectedNote, title],
  )
  const headline = useHeadlines(loadHeadlines, untitled).get(selectedNote?.id ?? '')
  const { findLinkTargets, createLinkedNote, discardLinkedNote, noteFromSelection } = making
  const { noteFromLink, setPicking, recentTemplates, setNoteDates } = making
  const { shownBuiltIn, pickBuiltIn, editBuiltInCopy } = making
  const { setNotesPinned, addTagToNotes, putTagOnNotes, removeTagFromNotes } = libraryChanges
  const { trashNotes, restoreNotes, changeBooks, moveNote } = libraryChanges
  const { setNotesStatus, setStatus } = board
  const { confirmDeleteMany, restoreTrashed } = trashActions
  const { showNotebookMenu, showChipMenu } = headerMenus
  const { outlineShown, caretLine, outlineFolds, toggleOutlineFold, jumpToHeading } = outline
  const { restoreKeyboard, takeEditorPlace, editorPlaced, takePreviewScroll, previewScrolled } =
    lastState
  const htmlDocument = useHtmlDocument(openText)
  const readingWidth = useNoteReadingWidth(openText)
  const shown = shownMode(mode, htmlDocument)
  const writing = useWritingTools()
  const showWritingTools = focus && editing && editorOnly(shown) && !htmlDocument
  const selectedTags = (selectedNote?.tagIds ?? []).flatMap(
    (id) => tags.find((tag) => tag.id === id) ?? [],
  )
  const noteBook =
    selectedNote?.bookId != null ? findBookNode(tree, selectedNote.bookId) : undefined
  const aiAccess: NoteAiAccess = noteBook
    ? {
        state: noteBook.aiAccess ? 'on' : 'off',
        onToggle: editing
          ? () => void changeBooks((c) => c.setBookAiAccess(noteBook.id, !noteBook.aiAccess))
          : undefined,
      }
    : { state: 'noBook' }
  // The services the title field and the header pickers use, so undo, sync and saving are theirs.
  const applyFrontMatter = (change: FrontMatterChange) => {
    if (!selected) return
    if (change.field === 'title') return rename(change.value)
    if (change.field === 'status') return void setStatus(selected, change.value)
    const { add, remove } = tagChanges(selectedTags, change.value)
    void changeBooks(async (c) => {
      for (const name of add) await c.addTag(selected, name)
      for (const tagId of remove) await c.removeTag(selected, tagId)
    })
  }
  const previewFields =
    selectedNote && !selectedIsTemplate
      ? {
          title,
          status: selectedNote.status,
          tags: selectedTags.map((tag) => tag.name),
          tagColors: tags.flatMap(({ name, color }) => (color ? [{ name, color }] : [])),
          canApply: editing,
        }
      : undefined
  const quickTagKey = commandKeys('note.quickTag')[0]
  const quickTagShortcut = quickTagKey ? shortcutLabel(quickTagKey) : undefined

  return (
    <main
      className="content"
      data-devot-part="editor"
      data-reading-width={readingWidth}
      inert={making.making}
    >
      <div className="toolbar editor-toolbar" data-devot-part="toolbar" data-tauri-drag-region>
        <div className="trail-buttons" data-tauri-drag-region>
          <FocusToggle
            active={focus}
            toggle={toggleFocus}
            focusEditor={() => {
              if (
                editing &&
                !switching &&
                !htmlDocument &&
                shown !== 'preview' &&
                document.activeElement !== titleRef.current
              )
                editorRef.current?.focus()
            }}
          />
          <div className="trail-history" data-tauri-drag-region="false">
            <button
              type="button"
              className="tool"
              aria-label={t('command.back')}
              title={
                titleWithKey('command.backTitle', 'note.back') + '\n' + t('command.historyHint')
              }
              {...historyButton(-1)}
              disabled={backAt === undefined}
              onClick={() => void step(-1)}
            >
              <ToolIcon name="nav.back" />
            </button>
            <span className="trail-history-divider" aria-hidden="true" />
            <button
              type="button"
              className="tool"
              aria-label={t('command.forward')}
              title={
                titleWithKey('command.forwardTitle', 'note.forward') +
                '\n' +
                t('command.historyHint')
              }
              {...historyButton(1)}
              disabled={forwardAt === undefined}
              onClick={() => void step(1)}
            >
              <ToolIcon name="nav.forward" />
            </button>
          </div>
        </div>
        {selected && !inTrash && !multiIds ? (
          <>
            <McpNoteActivity
              key={selected}
              noteId={selected}
              history={() => void noteActions.runOn('history', [selected])}
            />
            {showWritingTools ? writing.tools : null}
            <ModeControl mode={shown} htmlDocument={htmlDocument} onChange={setMode} />
            <button
              type="button"
              className="tool note-more"
              aria-label={t('note.more')}
              title={t('note.more')}
              aria-haspopup="menu"
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect()
                noteActions.menuAt(selected, { x: box.left, y: box.bottom })
              }}
            >
              <ToolIcon name="more.horizontal" />
            </button>
          </>
        ) : null}
      </div>
      {!focus && <NoteTabBar tabs={tabs} selected={selected} load={loadHeadlines} />}
      {multiIds ? (
        <SelectionSummary
          notes={selectedNotes}
          view={inTrash ? 'trash' : inTemplates ? 'templates' : 'notes'}
          tags={tags}
          headlines={loadHeadlines}
          onMove={() => void noteActions.runOn('move', multiIds)}
          onPin={(pinned) => void setNotesPinned(multiIds, pinned)}
          onStatus={(status) => void setNotesStatus(multiIds, status)}
          onAddTag={(name) => void addTagToNotes(multiIds, name)}
          onPutTag={(tagId) => void putTagOnNotes(multiIds, tagId)}
          onRemoveTag={(tagId) => void removeTagFromNotes(multiIds, tagId)}
          onCopyLinks={() => void noteActions.runOn('copyLink', multiIds)}
          onTrash={() => void trashNotes(multiIds)}
          onRestore={() => void restoreNotes(multiIds)}
          onDelete={() => confirmDeleteMany(multiIds)}
          readOnly={!editing}
          capped={searching && (results?.capped ?? false)}
        />
      ) : null}
      {core && selected && inTrash && !multiIds ? (
        <TrashView
          key={selected}
          core={core}
          noteId={selected}
          onRestore={() => void restoreTrashed(selected)}
          onDelete={(name) => setConfirm({ kind: 'one', id: selected, title: name })}
          readOnly={!editing}
        />
      ) : null}
      {core && selected && !inTrash && !multiIds ? (
        <>
          <NoteTitle
            inputRef={titleRef}
            ariaLabel={t('note.titleLabel')}
            placeholder={displayTitle('', headline)}
            value={title}
            readOnly={switching || !editing}
            onChange={rename}
            onArrowDown={() => void editNote('body', selected, true)}
            onEnter={() => {
              const tagField = tagInputRef.current
              if (tagField && !selectedIsTemplate) return tagField.focus()
              void editNote('body', selected)
            }}
          />
          {selectedIsTemplate ? (
            <p className="note-meta template-hint">{t('templates.editorHint')}</p>
          ) : (
            <div className="note-meta">
              <div className="note-meta-fields" inert={!editing}>
                <BookPicker
                  tree={tree}
                  value={selectedNote?.bookId ?? null}
                  onChange={(bookId) => void moveNote(selected, bookId)}
                  onMenu={(bookId, at) => void showNotebookMenu({ bookId }, at)}
                />
                <StatusPicker
                  value={selectedNote?.status ?? 'none'}
                  onChange={(status) => void setStatus(selected, status)}
                />
                <TagEditor
                  inputRef={tagInputRef}
                  tags={tags}
                  value={selectedNote?.tagIds ?? []}
                  onAdd={(name) => void changeBooks((c) => c.addTag(selected, name))}
                  onPut={(tagId) => void putTagOnNotes([selected], tagId)}
                  onRemove={(tagId) => void changeBooks((c) => c.removeTag(selected, tagId))}
                  quick={{
                    open: quickTagNote === selected,
                    onOpen: () => setQuickTagNote(selected),
                    onClose: () => setQuickTagNote(undefined),
                    counts: sidebarTagged,
                    shortcut: quickTagShortcut,
                    onCreate: async (name, color) => {
                      let created: string | undefined
                      await changeBooks(async (c) => {
                        created = await c.addTag(selected, name)
                        if (color) await c.setTagColor(created, color)
                      })
                      return created
                    },
                  }}
                  onChipMenu={(tagId, at) =>
                    void showChipMenu(
                      {
                        tagId,
                        filtered: activeFilter?.kind === 'tag' && activeFilter.tagId === tagId,
                      },
                      at,
                    )
                  }
                />
              </div>
              {selectedNote ? (
                <LiveNoteInfoSummary
                  inspectorInfoVisible={outline.tab.active === 'info'}
                  key={selected}
                  core={core}
                  text={openText}
                  inspectorPanel={infoPanel}
                  editor={editing && !switching ? editorRef : undefined}
                  onShowInspectorInfo={
                    outlineShown ? () => outline.tab.toggleInfo(selected) : undefined
                  }
                  info={{
                    noteId: selectedNote.id,
                    createdAt: selectedNote.createdAt,
                    updatedAt: selectedNote.updatedAt,
                  }}
                  note={previewFields}
                  onOpenNote={(id) => void select(id)}
                  onSetDates={editing ? setNoteDates : undefined}
                  onApplyFrontMatter={editing ? applyFrontMatter : undefined}
                  canLinkMentions={editing}
                  aiAccess={aiAccess}
                />
              ) : null}
            </div>
          )}
          {find.bar}
          {authorshipNotice ? (
            // A version the history bar shows lies over the text the notice would select.
            <div className="authorship-notice-slot" inert={historyBar.overlay !== null}>
              {authorshipNotice}
            </div>
          ) : null}
          <div
            className={`panes panes-${shown}`}
            ref={panesRef}
            data-outline={outlineShown || undefined}
            data-beside={(!focus && !!tabs.reference) || undefined}
          >
            <NoteEditor
              isTemplate={selectedIsTemplate}
              core={core}
              noteId={selected}
              takePreopened={takePreopened}
              onLoading={setEditorLoading}
              autoFocus={selected === takesKeyboard}
              autoFocusIfFree={selected === restoreKeyboard.current}
              hidden={shown === 'preview'}
              write={shown === 'write'}
              writingAids={showWritingTools ? writing.options : undefined}
              readingWidth={readingWidth}
              onText={openText.changed}
              links={{
                find: findLinkTargets,
                create: createLinkedNote,
                discard: discardLinkedNote,
                linked: () => track('note.created', { from: 'link' }),
              }}
              restoreRef={restoreRef}
              onFind={setEditorFind}
              onScrollPane={setEditorPane}
              handleRef={editorRef}
              onHandle={setEditorHandle}
              onOpenImage={setViewing}
              showImageMenu={showImageMenu}
              initialPlace={takeEditorPlace(selected)}
              onPlace={editorPlaced}
              onCounts={countsShown ? editorCounts.set : undefined}
              onVimMode={editorCounts.setVimMode}
              onCaretLine={caretLine.set}
              onNewFromSelection={
                inTrash || !editing ? undefined : () => void noteFromSelection(selected)
              }
              onAiEdit={
                inTrash || !editing
                  ? undefined
                  : (start) => setAiEditing({ noteId: selected, start })
              }
              suggester={inTrash ? undefined : suggester}
              onSuggestFailed={setSuggestNotice}
              onNewFromLink={inTrash || !editing ? undefined : () => void noteFromLink(selected)}
              onImagesRefused={setImageNotice}
              onOpenFailed={closeUnopenable}
              onEditRefused={(_id, code) => setChangeNotice(code)}
              onChooseTemplate={
                inTrash || !editing
                  ? undefined
                  : () => setPicking({ recent: recentTemplates.load(), into: selected })
              }
              onOpenNote={(id) => void select(id)}
              readOnly={!editing}
            />
            {editorOnly(shown) ? null : htmlDocument ? (
              <Suspense fallback={null}>
                <HtmlPage
                  key={selected}
                  text={openText}
                  noteId={selected ?? ''}
                  title={selectedNote?.title ?? ''}
                />
              </Suspense>
            ) : (
              <LivePreview
                core={core}
                text={openText}
                noteId={selected}
                frontMatterInInfo={!selectedIsTemplate}
                onOpenNote={(id) => void select(id)}
                onFind={setPreviewFind}
                onScrollPane={setPreviewPane}
                onOpenImage={setViewing}
                onImageMenu={showImageMenu}
                onToggleTask={
                  editing
                    ? (at, source) => void editorRef.current?.toggleTask(at, source)
                    : undefined
                }
                blocksEditable={editing}
                initialScroll={takePreviewScroll}
                onScroll={previewScrolled}
              />
            )}
            {outlineShown ? (
              <Inspector
                key={selected}
                noteId={selected}
                room={outline.outlineRoom}
                tab={outline.tab}
                infoRef={setInfoPanel}
                info={
                  selectedIsTemplate &&
                  selectedNote && (
                    <LiveNoteInfoSummary
                      inspectorInfoVisible={outline.tab.active === 'info'}
                      inline
                      core={core}
                      text={openText}
                      info={{
                        noteId: selected,
                        createdAt: selectedNote.createdAt,
                        updatedAt: selectedNote.updatedAt,
                      }}
                      editor={editing && !switching ? editorRef : undefined}
                      onOpenNote={(id) => void select(id)}
                    />
                  )
                }
                graph={
                  <Suspense fallback={null}>
                    <LocalGraphPanel
                      core={core}
                      noteId={selected}
                      updatedAt={selectedNote?.updatedAt}
                      shown={outline.tab.active === 'graph'}
                      onExpand={(id) => requestGraph(id)}
                      onOpenNote={(id, options) => {
                        if (options?.newWindow) void open.openNoteWindow(id)
                        else if (options?.source) onOpenSource(options.source)
                        else void select(id)
                      }}
                    />
                  </Suspense>
                }
                history={
                  <LazyHistory
                    key={selected}
                    inline
                    shown={outline.tab.active === 'history'}
                    core={core}
                    noteId={selected}
                    title={title}
                    books={view.books}
                    updatedAt={selectedNote?.updatedAt}
                    readOnly={!editing || switching}
                    onRestore={(update) => {
                      if (editorRef.current?.noteId === selected) restoreRef.current?.(update)
                    }}
                  />
                }
                outline={{
                  text: openText,
                  caret: caretLine,
                  mode: mode,
                  previewPane: previewPane,
                  folded: outlineFolds.current.get(selected) ?? NO_FOLDS,
                  onToggle: toggleOutlineFold,
                  onJump: jumpToHeading,
                  onLeave: () => editorRef.current?.focus(),
                }}
              />
            ) : null}
            {!focus && tabs.reference ? (
              <NoteReference
                key={tabs.key + tabs.reference.id}
                tabs={tabs}
                core={core}
                note={tabs.reference}
                split={shown === 'split'}
                inspectorWidth={outlineShown ? outline.outlineRoom.width : 0}
                onOpenNote={(id) => void select(id)}
              />
            ) : null}
            {historyBar.overlay}
          </div>
          {countsShown ? <LiveCountsFooter store={editorCounts} /> : null}
          {historyBar.bar}
        </>
      ) : shownBuiltIn ? (
        <Suspense fallback={null}>
          <BuiltInTemplate
            id={shownBuiltIn}
            readOnly={!editing}
            onUse={(id) => void pickBuiltIn(id)}
            onEditCopy={(id) => void editBuiltInCopy(id)}
          />
        </Suspense>
      ) : core && !selected && !inTrash && !multiIds ? (
        <EmptyNotePane
          editing={editing}
          onNewNote={() => void making.create()}
          onOpenToday={() => void making.openToday()}
          onOpenPalette={openPalette}
          onNewFromTemplate={() => making.setPicking({ recent: making.recentTemplates.load() })}
        />
      ) : null}
    </main>
  )
}
