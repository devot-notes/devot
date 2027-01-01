import { describe, expect, it, vi } from 'vitest'
import type { NoteSummary } from '../../../core'
import { withoutChanges } from './registry'
import { appHandlers, type AppCommandActions, type AppCommandState } from './appHandlers'

vi.mock('../licence', () => ({ editingAllowed: () => true }))

const note = (id: string, extra: Partial<NoteSummary> = {}): NoteSummary =>
  ({ id, title: id, bookId: null, pinned: false, tagIds: [], ...extra }) as NoteSummary

const state = (extra: Partial<AppCommandState> = {}): AppCommandState => ({
  coreReady: true,
  query: '',
  sidebarShown: true,
  syncScroll: true,
  historyBarShown: false,
  outlineShown: false,
  authorshipShown: false,
  listDates: 'relative',
  mirrorOn: false,
  inWorkspace: false,
  updateReady: false,
  focus: false,
  inTrash: false,
  inTemplates: false,
  trash: [],
  selected: undefined,
  multiIds: undefined,
  selectedNotes: [],
  listedIds: [],
  listedSet: new Set(),
  shownSelection: undefined,
  canBoard: false,
  boardShown: false,
  canGallery: false,
  galleryShown: false,
  tableShown: false,
  canGoBack: false,
  canGoForward: false,
  hasNext: false,
  hasPrevious: false,
  builtIn: undefined,
  openNote: undefined,
  selectedIsTemplate: false,
  tree: [],
  mode: 'edit',
  palette: { open: false, inTable: false, selection: false, link: false, image: null },
  findCommands: {},
  ...extra,
})

const actions = (): AppCommandActions => {
  const known: Record<string, unknown> = {}
  return new Proxy(known, {
    get: (_, name: string) => (known[name] ??= vi.fn<(...args: unknown[]) => void>()),
  }) as unknown as AppCommandActions
}

describe('appHandlers', () => {
  it('creates a fresh agent plan only when editing is available', async () => {
    const act = actions()
    const handlers = appHandlers(state({ openNote: note('a') }), act)
    await handlers['note.newAgentPlan']!.run()
    expect(act.newAgentPlan).toHaveBeenCalledOnce()
    expect(withoutChanges(handlers)['note.newAgentPlan']).toBeUndefined()
    expect(appHandlers(state({ coreReady: false }), act)['note.newAgentPlan']).toBeUndefined()
  })

  it('copies a handoff for one live note even in read-only mode', async () => {
    const act = actions()
    const one = state({ openNote: note('a'), selected: 'a', mode: 'preview' })
    const handlers = withoutChanges(appHandlers(one, act))
    await handlers['note.copyAgentHandoff']!.run()
    expect(act.runNoteAction).toHaveBeenCalledExactlyOnceWith('copyAgentHandoff', 'a')
    for (const other of [
      state(),
      state({ inTrash: true, selected: 'a' }),
      state({ multiIds: ['a', 'b'] }),
      { ...one, selectedIsTemplate: true },
    ]) {
      expect(appHandlers(other, act)['note.copyAgentHandoff']).toBeUndefined()
    }
  })

  it('opens the calendar without running Today, including in read-only workspaces once lists are ready', () => {
    const act = actions()
    const commands = withoutChanges(appHandlers(state({ inWorkspace: true }), act))
    commands['note.dailyCalendar']?.run()
    expect(act.openDailyCalendar).toHaveBeenCalledOnce()
    expect(act.openToday).not.toHaveBeenCalled()
    expect(appHandlers(state({ coreReady: false }), act)['note.dailyCalendar']).toBeUndefined()
    expect(
      appHandlers(state(), { ...act, openDailyCalendar: undefined })['note.dailyCalendar'],
    ).toBeUndefined()
  })

  it('offers Save Search only for a typed query once the core runs', () => {
    expect(appHandlers(state(), actions())['search.save']).toBeUndefined()
    expect(appHandlers(state({ query: ' a ' }), actions())['search.save']).toBeDefined()
    expect(
      appHandlers(state({ query: 'a', coreReady: false }), actions())['search.save'],
    ).toBeUndefined()
  })

  it('names the sidebar command after what it will do', () => {
    expect(appHandlers(state(), actions())['view.sidebar']?.label).toBe('command.hideSidebar')
    expect(appHandlers(state({ sidebarShown: false }), actions())['view.sidebar']?.label).toBe(
      'command.showSidebar',
    )
  })

  it('runs the batch commands on every selected note', async () => {
    const act = actions()
    const handlers = appHandlers(
      state({ multiIds: ['a', 'b'], selectedNotes: [note('a', { pinned: true }), note('b')] }),
      act,
    )
    expect(handlers['note.pin']?.label).toBe('batch.pin')
    expect(handlers['note.removeTag']).toBeUndefined()
    await handlers['note.moveAnywhere']?.run()
    expect(act.runOn).toHaveBeenCalledWith('move', ['a', 'b'])
  })

  it('restores or deletes a selection in the Trash instead of moving it', async () => {
    const act = actions()
    const handlers = appHandlers(state({ inTrash: true, multiIds: ['a'] }), act)
    expect(handlers['note.move']).toBeUndefined()
    await handlers['trash.restore']?.run()
    expect(act.restoreNotes).toHaveBeenCalledWith(['a'])
  })

  it('gives the open note its commands, without the editor ones in Preview', async () => {
    const act = actions()
    const open = state({ openNote: note('n'), selected: 'n' })
    const handlers = appHandlers(open, act)
    expect(handlers['note.pin']?.label).toBe('note.pin')
    expect(handlers['edit.pastePlain']).toBeDefined()
    expect(handlers['note.quickTag']).toBeDefined()
    await handlers['note.close']?.run()
    expect(act.closeNote).toHaveBeenCalled()
    expect(appHandlers({ ...open, mode: 'preview' }, act)['edit.pastePlain']).toBeUndefined()
  })

  it('routes exactly the line commands implemented by the editor and leaves its own menu alone', async () => {
    const { LINE_COMMANDS } = await import('../editor/lineCommands')
    const { COMMANDS } = await import('./registry')
    const runLine = vi.fn<(id: string) => void>()
    const editor = { runLine, pastePlain: vi.fn<() => void>(), pasteUrlAs: vi.fn<() => void>() }
    const act = actions()
    act.editor = () => editor as unknown as ReturnType<typeof act.editor>
    const handlers = appHandlers(state({ selected: 'n', openNote: note('n') }), act)
    expect(handlers['edit.contextMenu']).toBeUndefined()
    for (const { id } of COMMANDS) {
      if (id.startsWith('edit.')) await handlers[id]?.run()
    }
    expect(runLine.mock.calls.map(([id]) => id).sort()).toEqual([...LINE_COMMANDS].sort())
    expect(editor.pastePlain).toHaveBeenCalledOnce()
    expect(editor.pasteUrlAs).toHaveBeenCalledOnce()
    expect(act.openPalette).toHaveBeenCalledWith('line')
  })

  it('opens All Notes before making a note from the Trash', async () => {
    const act = actions()
    await appHandlers(state({ inTrash: true }), act)['note.new']?.run()
    expect(act.showLibrary).toHaveBeenCalledWith({ kind: 'all' })
    expect(act.create).toHaveBeenCalled()
  })

  it('leaves the library membership index lazy outside the board', () => {
    const ids = new Set(['a'])
    const contains = vi.spyOn(ids, 'has')
    const handlers = appHandlers(state({ selected: 'a', listedSet: ids }), actions())
    expect(handlers['status.next']).toBeUndefined()
    expect(contains).not.toHaveBeenCalled()
  })

  it('steps board cards for the open listed note', async () => {
    const act = actions()
    const handlers = appHandlers(
      state({ boardShown: true, selected: 'a', listedSet: new Set(['a']) }),
      act,
    )
    await handlers['status.next']?.run()
    expect(act.stepCards).toHaveBeenCalledWith(['a'], 1)
  })

  it('lets Find commands replace the window ones', () => {
    const find = { run: () => {} }
    expect(
      appHandlers(state({ findCommands: { 'palette.open': find } }), actions())['palette.open'],
    ).toBe(find)
  })

  it('offers Note Info for one note open, in the Trash too, but not for a template', () => {
    const one = note('a')
    expect(appHandlers(state(), actions())['view.noteInfo']).toBeUndefined()
    expect(appHandlers(state({ openNote: one }), actions())['view.noteInfo']).toBeDefined()
    expect(
      appHandlers(state({ openNote: one, selectedIsTemplate: true }), actions())['view.noteInfo'],
    ).toBeUndefined()
    expect(
      appHandlers(state({ inTrash: true, selected: 'a' }), actions())['view.noteInfo'],
    ).toBeDefined()
    expect(
      appHandlers(state({ inTrash: true, selected: 'a', multiIds: ['a', 'b'] }), actions())[
        'view.noteInfo'
      ],
    ).toBeUndefined()
  })

  it('opens the inspector on a tab only for an open note outside focus mode', async () => {
    const act = actions()
    const open = appHandlers(state({ openNote: note('n'), selected: 'n' }), act)
    await open['view.inspectorHistory']!.run()
    expect(act.showInspectorTab).toHaveBeenCalledWith('history')
    await open['view.outline']!.run()
    expect(act.showInspectorTab).toHaveBeenLastCalledWith('outline')
    expect(open['view.inspector']).toBeDefined()
    const shown = actions()
    await appHandlers(state({ openNote: note('n'), outlineShown: true }), shown)[
      'view.outline'
    ]!.run()
    expect(shown.showInspectorTab).not.toHaveBeenCalled()
    const focused = appHandlers(state({ openNote: note('n'), focus: true }), actions())
    expect(focused['view.inspectorInfo']).toBeUndefined()
    expect(appHandlers(state(), actions())['view.inspectorOutline']).toBeUndefined()
  })
})
