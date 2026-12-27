// @vitest-environment happy-dom
import { act, createRef, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BookNode } from '../../core/books'
import type { TagRecord } from '../../core/storage'
import { setCommandKeys } from './commands/registry'
import { Sidebar, type SidebarMenus } from './Sidebar'
import * as sidebarModel from './sidebar/model'
import * as tagColors from './tagColorStyle'
import * as editorPrefs from './editorSettings'
import { setLocale, t } from './i18n'
import { sectionStore, type SectionStore } from './sidebarSections'
import { memoryStorage } from '../../../tests/support/local-storage'

// Icons and the footer read the window (symbols, the mirror and backups); the
// sections are what these tests look at.
vi.mock('./icons/Icon', () => ({ Icon: () => null, SymbolIcon: () => null }))
vi.mock('./SidebarFooter', () => ({ SidebarFooter: () => null }))
vi.mock('./commands/shortcutSettings', () => ({ useKeymap: () => ({}) }))

const book: BookNode = {
  id: 'b1',
  name: 'Inbox',
  parentId: null,
  depth: 0,
  aiAccess: false,
  icon: null,
  iconColor: null,
  children: [],
}

const tag = (id: string, name: string): TagRecord => ({
  id,
  name,
  nameHlc: '1',
  color: null,
  colorHlc: '',
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  deletedHlc: null,
})

const noop = () => undefined

function sidebar(
  store: SectionStore,
  tree: BookNode[] = [book],
  more: Partial<ComponentProps<typeof Sidebar>> = {},
) {
  return (
    <Sidebar
      total={4}
      tree={tree}
      counts={new Map([['b1', 1]])}
      selection={{ kind: 'all' }}
      renaming={undefined}
      onSelect={noop}
      onCreateBook={noop}
      onRenameBook={noop}
      onRenameDone={noop}
      onMoveBook={noop}
      onPlaceBook={noop}
      onSetAiAccess={noop}
      onSetBookIcon={noop}
      onDeleteBook={noop}
      onExportBook={noop}
      onImportBook={noop}
      onMoveNotes={noop}
      filter={null}
      onFilter={noop}
      pinnedCount={0}
      statusCounts={new Map()}
      tags={[tag('t1', 'Tutorial')]}
      tagCounts={new Map([['t1', 2]])}
      onRenameTag={noop}
      onSetTagColor={noop}
      onDeleteTag={noop}
      templatesCount={0}
      trashCount={0}
      onSearchBooks={noop}
      onSearchTags={noop}
      onEmptyTrash={noop}
      onMarkAllAgentWritesSeen={noop}
      sectionStore={store}
      {...more}
    />
  )
}

function render(...args: Parameters<typeof sidebar>) {
  return renderToStaticMarkup(sidebar(...args))
}

const order = (html: string, texts: string[]) =>
  texts.map((text) => [text, html.indexOf(`>${text}<`)] as const)

describe('Sidebar sections', () => {
  it('puts the provided sidebar control in the titlebar', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      headerAction: <button aria-label="Hide Sidebar">Toggle</button>,
    })
    expect(html).toMatch(
      /data-devot-part="sidebar-titlebar"[^>]*><button aria-label="Hide Sidebar">Toggle<\/button><\/div>/,
    )
  })

  it('render in the order: All Notes, Pinned, Templates, Notebooks, Status, Tags, Trash', () => {
    const html = render(sectionStore(memoryStorage(), 'main'))
    const found = order(html, [
      'All Notes',
      'Pinned',
      'Templates',
      'Notebooks',
      'Status',
      'Tags',
      'Trash',
    ])
    expect(found.every(([, at]) => at >= 0)).toBe(true)
    const positions = found.map(([, at]) => at)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  it('hides the rows of a collapsed Tags section, and a fresh sidebar remembers it', () => {
    const storage = memoryStorage()
    expect(render(sectionStore(storage, 'main'))).toContain('Tutorial')
    sectionStore(storage, 'main').save(new Set(['tags']))
    const collapsed = render(sectionStore(storage, 'main'))
    expect(collapsed).not.toContain('Tutorial')
    expect(collapsed).toContain('aria-label="Expand Tags"')
    expect(collapsed).toContain('Active')
  })

  it('keeps a folded notebook shut after a restart', () => {
    const child: BookNode = {
      ...book,
      id: 'b2',
      name: 'Receipts',
      parentId: 'b1',
      depth: 1,
    }
    const parent: BookNode = { ...book, children: [child] }
    const storage = memoryStorage()
    expect(render(sectionStore(storage, 'main'), [parent])).toContain('Receipts')
    sectionStore(storage, 'main').saveBooks(new Set(['b1']))
    const folded = render(sectionStore(storage, 'main'), [parent])
    expect(folded).not.toContain('Receipts')
    expect(folded).toContain('aria-expanded="false"')
  })

  it('turns one chevron: down while a section is open, up while it is folded', () => {
    const storage = memoryStorage()
    const open = render(sectionStore(storage, 'main'))
    expect(open).toMatch(/aria-label="Collapse Tags"[^>]*><span class="chevron"><\/span>/)
    sectionStore(storage, 'main').save(new Set(['tags']))
    const folded = render(sectionStore(storage, 'main'))
    expect(folded).toMatch(
      /aria-label="Expand Tags"[^>]*><span class="chevron" data-turn="up"><\/span>/,
    )
  })

  it('shows a chevron on Status and Tags, a search on Notebooks and Tags', () => {
    const html = render(sectionStore(memoryStorage(), 'main'))
    expect(html).toContain('aria-label="Collapse Status"')
    expect(html).toContain('aria-label="Collapse Tags"')
    expect(html).toContain('aria-label="Search Notebooks"')
    expect(html).toContain('aria-label="Search Tags"')
    expect(html).toContain('aria-label="New Notebook"')
  })
})

describe('Unseen agent changes in the sidebar', () => {
  it('shows no row while every agent change has been seen', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      unseenAgents: { count: 0, noteIds: new Set() },
    })
    expect(html).not.toContain('Unseen Changes')
    expect(html).not.toContain('Mark All Read')
  })

  it('shows the unseen count right under All Notes, with Mark All Read', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      unseenAgents: { count: 3, noteIds: new Set(['n1', 'n2']) },
    })
    const found = order(html, ['All Notes', 'Unseen Changes', 'Pinned'])
    expect(found.every(([, at]) => at >= 0)).toBe(true)
    const positions = found.map(([, at]) => at)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(html).toContain('aria-label="Mark All Read"')
  })
})

describe('Saved searches in the sidebar', () => {
  const searches = [
    { id: 's1', name: 'In flight', count: 3 },
    { id: 's2', name: 'Mentions', count: null },
  ]

  it('sit between Status and Tags, each with its count, none for one with text', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], { savedSearches: searches })
    const positions = order(html, ['Status', 'Saved Searches', 'In flight', 'Mentions', 'Tags'])
    expect(positions.every(([, at]) => at >= 0)).toBe(true)
    const at = positions.map(([, each]) => each)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(html).toMatch(/In flight<\/span><span class="source-count">3</)
    expect(html).toMatch(/Mentions<\/span><\/button>/)
  })

  it('distinguishes saved views with the same name without expanding every row', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      savedSearches: [
        {
          id: 's1',
          name: 'Journal',
          count: 2,
          query: 'tag:summer',
          layout: 'table',
          duplicate: true,
        },
        {
          id: 's2',
          name: 'Journal',
          count: 1,
          query: 'tag:winter',
          layout: 'gallery',
          duplicate: true,
        },
        { id: 's3', name: 'Open', count: 3, query: 'has:todo', layout: 'board' },
      ],
    })
    expect(html).toContain('aria-description="Table · tag:summer"')
    expect(html).toContain('aria-description="Gallery · tag:winter"')
    expect(html.match(/class="saved-search-query"/g)).toHaveLength(2)
    expect(html).toContain('title="Board · has:todo"')
  })

  it('shows the one the search field runs as pressed', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      savedSearches: searches,
      activeSearch: 's2',
    })
    expect(html).toMatch(/data-sidebar-row="search:s2" tabindex="0"[^>]*aria-pressed="true"/)
    expect(html).toMatch(/data-sidebar-row="search:s1" tabindex="-1"[^>]*aria-pressed="false"/)
  })

  it('offers a shortcut to compose another search only in writable libraries', () => {
    const props = { savedSearches: searches, onNewSavedSearch: () => {} }
    expect(render(sectionStore(memoryStorage(), 'main'), [book], props)).toContain(
      'aria-label="New Saved Search"',
    )
    expect(
      render(sectionStore(memoryStorage(), 'main'), [book], { ...props, readOnly: true }),
    ).not.toContain('New Saved Search')
  })

  it('has no section without saved searches, and folds like the others', () => {
    expect(render(sectionStore(memoryStorage(), 'main'))).not.toContain('Saved Searches')
    const storage = memoryStorage()
    sectionStore(storage, 'main').save(new Set(['searches']))
    const folded = render(sectionStore(storage, 'main'), [book], { savedSearches: searches })
    expect(folded).toContain('aria-label="Expand Saved Searches"')
    expect(folded).not.toContain('In flight')
  })
})

describe('Sidebar in a workspace', () => {
  const top: BookNode = { ...book, id: 'w0', name: 'Work' }
  const space: BookNode = { ...book, id: 'w1', name: 'Projects', parentId: 'w0', depth: 1 }
  const sub: BookNode = { ...book, id: 'w2', name: 'Plans', parentId: 'w1', depth: 0 }
  const inWorkspace = () =>
    render(sectionStore(memoryStorage(), 'main'), [sub], {
      total: 3,
      selection: { kind: 'book', id: 'w1' },
      statusCounts: new Map([['active', 2]]),
      workspace: { book: space, parents: [top], library: [{ ...top, children: [space] }] },
      onOpenToday: noop,
      onOpenDailyCalendar: noop,
    })

  it('shows its title with the notebooks above it, and a way back up', () => {
    const html = inWorkspace()
    expect(html).toContain('aria-label="Workspace Projects"')
    expect(html).not.toContain('Daily Notes Calendar')
    expect(html).toContain('>Projects<')
    expect(html).toContain('aria-label="Open Work as Workspace"')
    expect(html).toContain('aria-label="Go Up a Level"')
  })

  it('shows All Notes, its sub-notebooks, Status and Tags, and no Pinned, Templates or Trash', () => {
    const html = inWorkspace()
    const found = order(html, ['Projects', 'All Notes', 'Notebooks', 'Plans', 'Status', 'Tags'])
    expect(found.every(([, at]) => at >= 0)).toBe(true)
    const positions = found.map(([, at]) => at)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    for (const hidden of ['Pinned', 'Templates', 'Trash', 'Inbox', 'Today\u2019s Note']) {
      expect(html).not.toContain(`>${hidden}<`)
    }
  })

  it('counts the workspace: All Notes is its notebook, shown as current', () => {
    const html = inWorkspace()
    expect(html).toMatch(/data-sidebar-row="book:w1"[^>]*aria-current="true"/)
    expect(html).toMatch(/All Notes<\/span><span class="source-count">3</)
    expect(html).toMatch(/Active<\/span><span class="source-count">2</)
  })

  it('shows no title outside a workspace', () => {
    const html = render(sectionStore(memoryStorage(), 'main'))
    expect(html).not.toContain('sidebar-workspace')
    expect(html).toContain('data-sidebar-row="all"')
  })
})

describe("Today's Note and pinned tags", () => {
  it("renders Today's Note in top Sources outside workspaces without stealing aria-current", () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      onOpenToday: noop,
    })
    expect(html).toContain('data-sidebar-row="today"')
    expect(html).toContain('>Today\u2019s Note<')
    expect(html).not.toMatch(/data-sidebar-row="today"[^>]*aria-current="true"/)
    const found = order(html, ['All Notes', 'Today\u2019s Note', 'Pinned', 'Templates'])
    expect(found.every(([, at]) => at >= 0)).toBe(true)
    const positions = found.map(([, at]) => at)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  it('keeps the calendar trigger separate from the Today row action', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), [book], {
      onOpenToday: noop,
      onOpenDailyCalendar: noop,
    })
    expect(html).toMatch(
      /data-sidebar-row="today"[^>]*>.*?<\/button><button[^>]*aria-label="Daily Notes Calendar"/,
    )
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html.match(/data-sidebar-row="today"/g)).toHaveLength(1)
  })

  it('renders pinned tags ahead of unpinned tags with data-pinned and tag-pin indicator', () => {
    const storage = memoryStorage()
    storage.setItem('devot.pinnedTags', JSON.stringify(['t3']))
    const html = render(sectionStore(storage, 'main'), [book], {
      tags: [tag('t1', 'Alpha'), tag('t2', 'Beta'), tag('t3', 'Gamma')],
      tagCounts: new Map([
        ['t1', 1],
        ['t2', 2],
        ['t3', 3],
      ]),
      pinnedTagStore: storage,
    })
    const posT3 = html.indexOf('data-motion-key="tag:t3"')
    const posT1 = html.indexOf('data-motion-key="tag:t1"')
    const posT2 = html.indexOf('data-motion-key="tag:t2"')
    expect(posT3).toBeGreaterThan(-1)
    expect(posT3).toBeLessThan(posT1)
    expect(posT1).toBeLessThan(posT2)
    expect(html).toMatch(/data-sidebar-row="tag:t3"[^>]*data-pinned="true"/)
    expect(html).toContain('class="tag-pin"')
  })
})

describe('finding a notebook in narrow or folded trees', () => {
  const child: BookNode = {
    ...book,
    id: 'b2',
    name: 'Quarterly notes',
    parentId: book.id,
    depth: 1,
  }
  const sibling: BookNode = { ...child, id: 'b3', name: 'Release planning' }
  const tree = [{ ...book, children: [child, sibling] }]

  it('exposes full names, exact large counts and sibling position without replacing the tree label', () => {
    const html = render(sectionStore(memoryStorage(), 'main'), tree, {
      counts: new Map([['b2', 125000]]),
    })
    expect(html).toMatch(
      /data-sidebar-row="book:b2"[^>]*aria-level="2"[^>]*aria-posinset="1"[^>]*aria-setsize="2"/,
    )
    expect(html).toMatch(/data-sidebar-row="book:b3"[^>]*aria-posinset="2"[^>]*aria-setsize="2"/)
    expect(html).toContain('title="Quarterly notes"')
    expect(html).toContain('title="125,000"')
    expect(html).toContain('title="Tutorial"')
  })

  it('makes the nearest visible ancestor the Tab stop without changing the stored selection', () => {
    const store = sectionStore(memoryStorage(), 'main')
    store.saveBooks(new Set(['b1']))
    const html = render(store, tree, { selection: { kind: 'book', id: 'b2' } })
    expect(html).toMatch(/data-sidebar-row="book:b1"[^>]*aria-selected="false"[^>]*tabindex="0"/i)
    expect(html).toMatch(/data-sidebar-row="all"[^>]*tabindex="-1"/i)
    expect(html).not.toContain('Quarterly notes')
    expect(store.loadBooks()).toEqual(new Set(['b1']))
    const filtered = render(store, tree, {
      selection: { kind: 'book', id: 'b2' },
      filter: { kind: 'tag', tagId: 't1' },
    })
    expect(filtered).toMatch(/data-sidebar-row="tag:t1"[^>]*tabindex="0"/i)
  })

  it('describes a pinned tag without adding pin text to the name', () => {
    const storage = memoryStorage()
    storage.setItem('devot.pinnedTags', JSON.stringify(['t1']))
    const html = render(sectionStore(storage, 'main'), tree, { pinnedTagStore: storage })
    expect(html).toMatch(/data-sidebar-row="tag:t1"[^>]*aria-description="Pinned"/)
  })
})

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

describe('finding and navigating notebooks and tags', () => {
  const rootBook = {
    ...book,
    id: 'archive',
    name: 'Archive',
    children: [
      {
        ...book,
        id: 'year',
        name: '2026',
        depth: 1,
        parentId: 'archive',
        children: [{ ...book, id: 'leaf', name: 'Invoices', depth: 2, parentId: 'year' }],
      },
    ],
  }
  const other = {
    ...book,
    id: 'travel',
    name: 'Travel',
    children: [{ ...book, id: 'more', name: 'Invoices', depth: 1, parentId: 'travel' }],
  }
  let root: ReturnType<typeof createRoot> | undefined
  afterEach(() => {
    act(() => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    vi.restoreAllMocks()
    setCommandKeys(undefined)
    delete document.documentElement.dataset['motion']
  })
  function mount(
    more: Partial<ComponentProps<typeof Sidebar>> = {},
    opened: 'books' | 'tags' | undefined = undefined,
  ) {
    const storage = memoryStorage()
    const store = sectionStore(storage, 'finder')
    store.save(
      new Set((['books', 'tags', 'status'] as const).filter((section) => section !== opened)),
    )
    store.saveBooks(new Set(['archive', 'year', 'travel']))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const onSelect = vi.fn<ComponentProps<typeof Sidebar>['onSelect']>()
    const onFilter = vi.fn<ComponentProps<typeof Sidebar>['onFilter']>()
    const update = (next: Partial<ComponentProps<typeof Sidebar>> = {}) =>
      act(() => {
        root!.render(sidebar(store, [rootBook, other], { onSelect, onFilter, ...more, ...next }))
      })
    update()
    const row = (key: string) =>
      host.querySelector<HTMLElement>('[data-sidebar-row="' + key + '"]')!
    const trigger = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Find in Sidebar"]')!
    const input = () => host.querySelector<HTMLInputElement>('[role="combobox"]')!
    const active = () =>
      document.getElementById(input()?.getAttribute('aria-activedescendant') ?? '')
    const press = async (key: string, extra: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })
      await act(async () => {
        document.activeElement?.dispatchEvent(event)
      })
      return event.defaultPrevented
    }
    const type = (text: string, field = input()) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    return {
      row,
      trigger,
      host,
      active,
      input,
      press,
      type,
      store,
      storage,
      onFilter,
      onSelect,
      update,
    }
  }

  it('combines tags with Command-click while an ordinary click still opens just that tag', () => {
    const toggle = vi.fn<(id: string) => void>()
    const { row, host, onFilter, update } = mount(
      {
        tags: [tag('t1', 'Alpha'), tag('t2', 'Beta')],
        searchTagIds: ['t1', 't2'],
        onToggleSearchTag: toggle,
      },
      'tags',
    )
    const first = row('tag:t1')
    const last = row('tag:t2')
    expect(first.getAttribute('aria-pressed')).toBe('true')
    expect(last.getAttribute('aria-pressed')).toBe('true')
    expect(last.tabIndex).toBe(0)
    expect(first.tabIndex).toBe(-1)
    expect(first.title).toContain('Command-click')
    act(() => {
      last.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
      last.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, metaKey: true }))
    })
    expect(toggle).toHaveBeenCalledExactlyOnceWith('t2')
    expect(onFilter).not.toHaveBeenCalled()
    expect(host.querySelector('.book-name-field')).toBeNull()
    update({ searchTagIds: ['t1'] })
    expect(last.getAttribute('aria-pressed')).toBe('false')
    expect(first.tabIndex).toBe(0)
    act(() => first.click())
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ kind: 'tag', tagId: 't1' })
  })

  it('moves keyboard focus among tags without dropping the current selection', async () => {
    const toggle = vi.fn<(id: string) => void>()
    const { row, press, onFilter } = mount(
      {
        tags: [tag('t1', 'Alpha'), tag('t2', 'Beta')],
        filter: { kind: 'tag', tagId: 't1' },
        onToggleSearchTag: toggle,
      },
      'tags',
    )
    row('tag:t1').focus()
    expect(await press('ArrowDown', { shiftKey: true })).toBe(true)
    const next = row('tag:t2')
    expect(document.activeElement).toBe(next)
    expect(next.getAttribute('aria-keyshortcuts')).toContain('Shift+Space')
    expect(await press(' ', { shiftKey: true, isComposing: true })).toBe(false)
    expect(await press(' ', { shiftKey: true })).toBe(true)
    expect(await press(' ', { shiftKey: true, repeat: true })).toBe(true)
    expect(toggle).toHaveBeenCalledExactlyOnceWith('t2')
    expect(await press('ArrowUp', { shiftKey: true })).toBe(true)
    expect(document.activeElement).toBe(row('tag:t1'))
    expect(onFilter).not.toHaveBeenCalled()
  })

  it('keeps a configured tag command ahead of the selection keys', async () => {
    const toggle = vi.fn<(id: string) => void>()
    const { row, press, host } = mount({ onToggleSearchTag: toggle }, 'tags')
    setCommandKeys(new Map([['tag.rename', ['Shift+Space']]]))
    row('tag:t1').focus()
    expect(await press(' ', { shiftKey: true })).toBe(true)
    expect(host.querySelector('.book-name-field')).not.toBeNull()
    expect(toggle).not.toHaveBeenCalled()
  })

  it('announces search limits beside the affected tag until the search changes', () => {
    const { row, update } = mount(
      {
        onToggleSearchTag: noop,
        blockedSearchTag: 't1',
      },
      'tags',
    )
    const message = () => row('tag:t1').parentElement!.querySelector('[role="status"]')
    expect(message()?.textContent).toContain('10 terms')
    update({ blockedSearchTag: undefined })
    expect(message()).toBeNull()
  })

  it('restores a tag row after keyboard rename or cancel without stealing a pointer destination', async () => {
    const onRenameTag = vi.fn<ComponentProps<typeof Sidebar>['onRenameTag']>()
    const { row, press, host, type, onFilter } = mount({ onRenameTag }, 'tags')
    const field = () => host.querySelector<HTMLInputElement>('.book-name-field')!
    row('tag:t1').focus()
    expect(await press('F2', { isComposing: true })).toBe(false)
    expect(field()).toBeNull()
    await press('F2')
    expect(document.activeElement).toBe(field())
    type(' Projects ', field())
    await press('Enter')
    expect(onRenameTag).toHaveBeenCalledExactlyOnceWith('t1', 'Projects')
    expect(document.activeElement).toBe(row('tag:t1'))
    await press('F2')
    await press('Escape')
    expect(document.activeElement).toBe(row('tag:t1'))
    await press('F2')
    await act(async () => {
      row('all').focus()
    })
    expect(document.activeElement).toBe(row('all'))
    expect(onRenameTag).toHaveBeenCalledTimes(1)
    expect(onFilter).not.toHaveBeenCalled()
  })

  it('reserves disclosure clicks for parents and never starts renaming from a chevron', async () => {
    const { row, host } = mount({ tree: [book, rootBook] }, 'books')
    const chevron = row('book:archive').querySelector('.disclosure')!
    await act(async () => {
      chevron.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(host.querySelector('.book-name-field')).toBeNull()
    expect(row('book:b1').querySelector('.disclosure')).toBeNull()
  })

  it('uses the measured page to skip rows, stops at the scroll boundaries and leaves modified keys alone', async () => {
    const tags = Array.from({ length: 8 }, (_, index) => tag(String(index), 'Tag ' + index))
    const { row, host, press, onFilter, onSelect } = mount({ tags }, 'tags')
    Object.defineProperty(host.querySelector('.sidebar-scroll')!, 'clientHeight', { value: 120 })
    for (const el of host.querySelectorAll('[data-sidebar-row]'))
      Object.defineProperty(el, 'offsetHeight', { value: 30 })
    row('tag:1').focus()
    expect(await press('PageDown', { ctrlKey: true, altKey: true })).toBe(false)
    expect(await press('PageDown', { isComposing: true })).toBe(false)
    expect(await press('PageDown')).toBe(true)
    expect(document.activeElement).toBe(row('tag:4'))
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ kind: 'tag', tagId: '4' })
    await press('PageUp')
    expect(document.activeElement).toBe(row('tag:1'))
    await press('PageUp')
    expect(document.activeElement).toBe(row('tag:0'))
    row('tag:6').focus()
    await press('PageDown')
    expect(document.activeElement).toBe(row('tag:7'))
    row('all').focus()
    await press('PageUp')
    expect(document.activeElement).toBe(row('all'))
    row('trash').focus()
    await press('PageDown')
    expect(document.activeElement).toBe(row('trash'))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('moves between an expanded section and its first row, preserving assistive shortcuts', async () => {
    document.documentElement.dataset['motion'] = 'reduced'
    const { row, host, press, onSelect } = mount({ tree: [book] }, 'books')
    const toggle = host.querySelector<HTMLButtonElement>('[aria-controls="books-tree"]')!
    row('book:b1').focus()
    expect(await press('ArrowLeft', { ctrlKey: true, altKey: true })).toBe(false)
    expect(await press('ArrowLeft')).toBe(true)
    expect(document.activeElement).toBe(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(await press('ArrowRight', { ctrlKey: true, altKey: true })).toBe(false)
    await press('ArrowRight')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await press('ArrowDown')
    expect(document.activeElement).toBe(row('book:b1'))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'book', id: 'b1' },
      { clearFilter: true },
    )
  })

  it('reverses a closing branch on Right before any focus can land in disappearing rows', async () => {
    const tree = [{ ...book, children: [{ ...book, id: 'inner', parentId: book.id, depth: 1 }] }]
    const { row, host, press, onSelect } = mount({ tree }, 'books')
    const group = host.querySelector<HTMLElement>('[role="group"]')!
    const animations: Animation[] = []
    vi.spyOn(group, 'animate').mockImplementation(() => {
      const motion = Object.assign(new EventTarget(), {
        cancel: vi.fn<() => void>(),
      }) as unknown as Animation
      animations.push(motion)
      return motion
    })
    row('book:b1').focus()
    await press('ArrowLeft')
    expect(animations).toHaveLength(1)
    await press('ArrowRight')
    expect(animations[0]?.cancel).toHaveBeenCalledOnce()
    await act(async () => {
      animations[0]?.dispatchEvent(new Event('finish'))
    })
    expect(document.activeElement).toBe(row('book:b1'))
    expect(row('book:inner')).not.toBeNull()
    expect(onSelect).not.toHaveBeenCalled()
    await press('ArrowRight')
    expect(document.activeElement).toBe(row('book:inner'))
  })

  it('selects a focused parent with Space after collapsing the selected branch, keeping rename on Return', async () => {
    const { row, host, press, onSelect } = mount(
      { selection: { kind: 'book', id: 'leaf' } },
      'books',
    )
    row('book:archive').focus()
    expect(await press(' ')).toBe(true)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'book', id: 'archive' },
      { clearFilter: true },
    )
    await press('Enter')
    expect(document.activeElement).toBe(host.querySelector('.book-name-field'))
  })

  it('does not traverse a folded tree for keyboard navigation or rebuild it for count changes', async () => {
    const walked = vi.spyOn(sidebarModel, 'visibleRows')
    const tree = [rootBook, other]
    const { row, press, update } = mount({ tree })
    expect(walked).not.toHaveBeenCalled()
    row('all').focus()
    await press('A')
    expect(walked).not.toHaveBeenCalled()
    await press('Enter')
    expect(walked).toHaveBeenCalledOnce()
    update({ counts: new Map([['archive', 128]]) })
    expect(walked).toHaveBeenCalledOnce()
  })

  it('limits work for a single row change in large collections', () => {
    const many = 500
    const tags = Array.from({ length: many }, (_, i) => tag(String(i), 'Topic ' + i))
    const tree = Array.from({ length: many }, (_, i) => ({
      ...book,
      id: String(i),
      name: 'Book ' + i,
    }))
    const sections = sectionStore(memoryStorage(), 'many')
    const icons = vi.spyOn(editorPrefs, 'useEditorSetting')
    const dots = vi.spyOn(tagColors, 'tagDotClass')
    const count = vi.spyOn(sidebarModel, 'format')
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    const { update } = mount({ tags, tree, sectionStore: sections })
    expect(icons.mock.calls.length).toBeGreaterThanOrEqual(many)
    expect(dots.mock.calls.length).toBeGreaterThanOrEqual(many)
    icons.mockClear()
    dots.mockClear()
    count.mockClear()
    rects.mockClear()
    update({ filter: { kind: 'tag', tagId: '10' } })
    expect(icons).not.toHaveBeenCalled()
    expect(dots).not.toHaveBeenCalled()
    expect(count.mock.calls.length).toBeLessThan(10)
    update({ tags: [...tags, tag('end', 'Final')] })
    expect(dots).toHaveBeenCalledOnce()
    expect(rects.mock.calls.length).toBeLessThan(10)
  })

  it('keeps motion for a short visible list even with hundreds of folded notebooks', () => {
    const tree = Array.from({ length: 500 }, (_, index) => ({ ...book, id: String(index) }))
    const { row, update } = mount({ tree }, 'tags')
    const measure = vi.spyOn(row('tag:t1').parentElement!, 'getBoundingClientRect')
    update({ tags: [tag('t1', 'Tutorial'), tag('more', 'More')] })
    expect(measure).toHaveBeenCalled()
  })

  it('refreshes cached contents on name, count and language changes without retaining old handlers', async () => {
    const sectionStoreForTest = sectionStore(memoryStorage(), 'updated')
    const { row, update, onFilter } = mount({ sectionStore: sectionStoreForTest, tree: [book] })
    const changed = vi.fn<ComponentProps<typeof Sidebar>['onFilter']>()
    update({
      tree: [{ ...book, name: 'Project', aiAccess: true }],
      counts: new Map([['b1', 1234]]),
      tags: [tag('t1', 'Product')],
      tagCounts: new Map([['t1', 98]]),
      onFilter: changed,
    })
    const label = () => row('book:b1').querySelector('.book-ai')?.getAttribute('aria-label')
    expect(row('book:b1').textContent).toContain('Project')
    expect(row('book:b1').textContent).toContain('1,234')
    expect(row('tag:t1').textContent).toContain('Product')
    expect(row('tag:t1').textContent).toContain('98')
    act(() => row('tag:t1').click())
    expect(changed).toHaveBeenCalledExactlyOnceWith({ kind: 'tag', tagId: 't1' })
    expect(onFilter).not.toHaveBeenCalled()
    const english = label()
    try {
      await act(async () => {
        await setLocale('zh-hans')
      })
      expect(label()).toBe(t('book.aiAccessOn'))
      expect(label()).not.toBe(english)
    } finally {
      await act(async () => {
        await setLocale('en')
      })
    }
  })

  it('makes a requested inline name reachable through folded ancestors and keeps unrelated branches closed', async () => {
    const onRenameBook = vi.fn<ComponentProps<typeof Sidebar>['onRenameBook']>()
    const { host, update, row, press, type, store, input } = mount({ onRenameBook })
    row('all').focus()
    await press('/')
    expect(document.activeElement).toBe(input())
    // The finder hides regular rows with display:none. A field cannot gain
    // focus until the finder has gone, even if its ancestors are open.
    const focus = HTMLInputElement.prototype.focus
    vi.spyOn(HTMLInputElement.prototype, 'focus').mockImplementation(function (
      this: HTMLInputElement,
      options,
    ) {
      if (this.classList.contains('book-name-field') && input()) return
      focus.call(this, options)
    })
    update({ renaming: 'leaf' })
    expect(input()).toBeNull()
    const field = host.querySelector<HTMLInputElement>('.book-name-field')
    expect(field).not.toBeNull()
    expect(document.activeElement).toBe(field)
    expect(store.loadBooks()).toEqual(new Set(['travel']))
    expect(store.load()).toEqual(new Set(['status', 'tags']))
    type('  Revised  ', field!)
    await press('Enter')
    expect(onRenameBook).toHaveBeenCalledExactlyOnceWith('leaf', 'Revised')
    expect(document.activeElement).toBe(row('book:leaf'))
  })

  it('does not build menu lookups for a closed menu, or reveal a stale rename outside the workspace', () => {
    const tags = Array.from({ length: 100 }, (_, index) => tag(String(index), 'Label ' + index))
    const lookups = vi.spyOn(tags, 'find')
    const neighbors = vi.spyOn(sidebarModel, 'neighbours')
    const { host, store } = mount({ tags, tree: [other], renaming: 'leaf' })
    expect(host.querySelector('.book-name-field')).toBeNull()
    expect(host.querySelector('#books-tree')).toBeNull()
    expect(store.loadBooks()).toEqual(new Set(['archive', 'year', 'travel']))
    expect(lookups).not.toHaveBeenCalled()
    expect(neighbors).not.toHaveBeenCalled()
  })

  it('reuses keyboard menu placement until the notebook tree changes', async () => {
    const lookup = vi.spyOn(sidebarModel, 'neighbours')
    const { row, press, update } = mount({ tree: [book] }, 'books')
    expect(lookup).not.toHaveBeenCalled()
    row('book:b1').focus()
    await press('F2')
    await press('Escape')
    await press('F2')
    await press('Escape')
    expect(lookup).toHaveBeenCalledOnce()
    update({ tree: [other, book] })
    row('book:b1').focus()
    await press('F2')
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('opens a tag menu from the list heading even when the tag row is folded', async () => {
    const menus = createRef<SidebarMenus>()
    const { host, press } = mount({ menus, tags: [tag('with"quote', 'Label')] })
    await act(async () => {
      menus.current?.tag('with"quote', { x: 40, y: 50 })
    })
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    expect(host.querySelector('#tags-list')).toBeNull()
    await press('Escape')
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })

  it('finds duplicate names by parent path and reveals only that branch on Enter', async () => {
    const { row, host, active, input, press, type, store, storage, onFilter, onSelect } = mount()
    row('all').focus()
    expect(await press('/')).toBe(true)
    expect(document.activeElement).toBe(input())
    type('Invoices')
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2)
    expect(active()?.textContent).toContain('Archive')
    await press('ArrowDown')
    expect(active()?.textContent).toContain('Travel')
    type('2026 Invoices')
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(1)
    expect(onSelect).not.toHaveBeenCalled()
    const writes = vi.spyOn(storage, 'setItem')
    await press('Enter')
    expect(input()).toBeNull()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'book', id: 'leaf' },
      { clearFilter: true },
    )
    expect(onFilter).not.toHaveBeenCalled()
    expect(store.load()).toEqual(new Set(['tags', 'status']))
    expect(store.loadBooks()).toEqual(new Set(['travel']))
    expect(writes.mock.calls.filter(([key]) => key.includes('BooksCollapsed'))).toHaveLength(1)
    expect(document.activeElement).toBe(row('book:leaf'))
  })

  it('handles a pinned tag, full-width input, composition, and cancel without changing the selection', async () => {
    const pinnedTagStore = memoryStorage()
    pinnedTagStore.setItem('devot.pinnedTags', JSON.stringify(['z']))
    const { row, active, input, press, type, store, onFilter, onSelect } = mount({
      pinnedTagStore,
      tags: [tag('a', 'Cafe'), tag('z', 'Caf\u00e9')],
    })
    row('all').focus()
    expect(await press('/', { metaKey: true })).toBe(false)
    expect(await press('g', { isComposing: true })).toBe(false)
    expect(input()).toBeNull()
    await press('#')
    expect(input()?.value).toBe('#')
    type('#\uff23\uff21\uff26\uff25')
    expect(active()?.textContent).toContain('Caf\u00e9')
    await press('Enter', { isComposing: true })
    await press('Enter', { keyCode: 229 })
    await press('Escape')
    expect(input()).toBeNull()
    expect(document.activeElement).toBe(row('all'))
    expect(store.load()).toEqual(new Set(['books', 'tags', 'status']))
    expect(onFilter).not.toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
    await press('#')
    await act(async () => active()!.click())
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ kind: 'tag', tagId: 'z' })
    expect(document.activeElement).toBe(row('tag:z'))
    expect(store.load()).toEqual(new Set(['books', 'status']))
  })

  it('keeps a bounded result list and searches beyond its first page', async () => {
    const { trigger, input, press, active, host, type, onFilter } = mount({
      readOnly: true,
      tags: Array.from({ length: 501 }, (_, index) => tag(String(index), 'Item ' + index)),
    })
    act(() => trigger().click())
    expect(input()).toBe(document.activeElement)
    type('#')
    const visible = host.querySelectorAll('[role="option"]').length
    expect(visible).toBeGreaterThan(0)
    expect(visible).toBeLessThanOrEqual(50)
    expect(active()?.getAttribute('aria-setsize')).toBe('501')
    await press('PageDown')
    expect(active()?.getAttribute('aria-posinset')).toBe(String(visible + 1))
    type('missing-title')
    expect(active()).toBeNull()
    await press('Enter')
    expect(onFilter).not.toHaveBeenCalled()
    type('Item 500')
    await press('Enter')
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ kind: 'tag', tagId: '500' })
  })

  it('preserves an explicit keyboard choice across sync updates and never opens a replacement after deletion', async () => {
    const tags = [tag('a', 'Alpha'), tag('b', 'Beta')]
    const { row, active, press, update, onFilter } = mount({ tags })
    row('all').focus()
    await press('#')
    await press('ArrowDown')
    expect(active()?.textContent).toContain('Beta')
    update({ tags: [tag('new', 'Aardvark'), ...tags] })
    expect(active()?.textContent).toContain('Beta')
    update({ tags: [tag('a', 'Alpha')] })
    expect(active()).toBeNull()
    await press('Enter')
    expect(onFilter).not.toHaveBeenCalled()
    await press('ArrowDown')
    await press('Enter')
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ kind: 'tag', tagId: 'a' })
  })

  it('does not steal remapped row shortcuts, rename input, or assistive key combinations', async () => {
    setCommandKeys(new Map([['notebook.rename', ['R']]]))
    const { row, input, press, host } = mount({ renaming: 'archive' })
    const field = host.querySelector<HTMLInputElement>('.book-name-field')!
    field.focus()
    await press('T')
    expect(input()).toBeNull()
    row('all').focus()
    expect(await press('T', { ctrlKey: true, altKey: true })).toBe(false)
    expect(await press('f', { repeat: true })).toBe(false)
    expect(input()).toBeNull()
    row('book:archive').focus()
    expect(await press('r', { code: 'KeyR' })).toBe(true)
    expect(input()).toBeNull()
  })

  it('restores the trigger on Escape and leaves an outside control focused on dismissal', async () => {
    const { trigger, input, press, onSelect, onFilter } = mount()
    act(() => trigger().click())
    await press('Escape')
    expect(document.activeElement).toBe(trigger())
    act(() => trigger().click())
    const outside = document.createElement('button')
    document.body.append(outside)
    act(() => outside.focus())
    expect(input()).toBeNull()
    expect(document.activeElement).toBe(outside)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onFilter).not.toHaveBeenCalled()
  })

  it('limits lookup to the displayed workspace and closes it if the workspace changes', async () => {
    const { row, input, press, active, update, onSelect } = mount({
      tags: [],
      tree: rootBook.children,
      workspace: { book: rootBook, parents: [], library: [rootBook, other] },
    })
    row('book:archive').focus()
    await press('T')
    expect(input()?.value).toBe('T')
    expect(active()).toBeNull()
    update({
      workspace: { book: other, parents: [], library: [rootBook, other] },
      tree: other.children,
    })
    expect(input()).toBeNull()
    expect(onSelect).not.toHaveBeenCalled()
  })
})
