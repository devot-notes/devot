// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { AgentHistoryDialog } from './AgentHistoryDialog'
import type { AgentOperation } from './agentReviews'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('shows partial and reviewed changes using only the current library names', async () => {
  const actor = { kind: 'mcp' as const, session: 's', name: 'Test agent', process: 'p' }
  const entries: AgentOperation[] = [
    {
      action: 'direct',
      at: 42,
      receipt: {
        id: 'u1',
        actor,
        operation: 'notes.update',
        outcome: 'partial',
        error: 'E_STORAGE_FULL',
        commits: [{ kind: 'note', noteId: 'n', source: 'a', target: 'b', before: 3, after: 4 }],
      },
    },
    {
      action: 'undo',
      at: 41,
      receipt: {
        id: 'u2',
        actor,
        items: [{ id: 'n', bookId: 'a', before: 2, after: 3, outcome: 'undone' }],
      },
    },
  ]
  const core = { agentOperationHistory: async () => entries }
  const host = document.createElement('div')
  const root = createRoot(host)
  const onOpenNote = vi.fn<(id: string) => void>()
  const render = (title: string, removed = false) =>
    root.render(
      <AgentHistoryDialog
        core={core}
        notes={
          removed
            ? [{ id: 'other', title }]
            : [
                { id: 'other', title },
                { id: 'n', title },
              ]
        }
        onOpenNote={onOpenNote}
        books={[
          { id: 'a', name: 'Inbox' },
          { id: 'b', name: 'Work' },
        ]}
        onClose={vi.fn<() => void>()}
      />,
    )
  try {
    await act(async () => render('Original'))
    expect(host.textContent).toContain('Test agent')
    expect(host.textContent).toContain('Partly applied')
    expect(host.textContent).toContain('E_STORAGE_FULL')
    expect(host.textContent).toContain('Inbox → Work')
    expect(host.textContent).toContain('3 → 4')
    expect(host.textContent).toContain('Undone')
    await act(async () => render('Renamed'))
    expect(host.textContent).not.toContain('Original')
    expect(host.textContent).toContain('Renamed')
    const links = host.querySelectorAll<HTMLButtonElement>('details p button')
    expect(links).toHaveLength(2)
    expect(links[0]!.textContent).toBe('Renamed')
    links[0]!.click()
    links[1]!.click()
    expect(onOpenNote.mock.calls).toEqual([['n'], ['n']])
    await act(async () => render('Renamed', true))
    expect(host.querySelector('details p button')).toBeNull()
    expect(host.textContent).toContain('n · Inbox')
  } finally {
    await act(async () => root.unmount())
  }
})

it('retries a failed history read in place', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const agentOperationHistory = vi
    .fn<() => Promise<AgentOperation[]>>()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce([])
  try {
    await act(async () =>
      root.render(
        <AgentHistoryDialog
          core={{ agentOperationHistory }}
          notes={[]}
          books={[]}
          onClose={() => {}}
        />,
      ),
    )
    const retry = host.querySelector<HTMLButtonElement>('[role=alert] button')
    expect(retry).toBeTruthy()
    await act(async () => retry!.click())
    expect(agentOperationHistory).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[role=alert]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})

const activityActor = {
  kind: 'mcp' as const,
  session: 'private-session',
  name: 'Proofreader',
  process: 'private-process',
}
const activityDate = new Date(2026, 8, 4, 12).getTime()
const activityEntries: AgentOperation[] = [
  {
    action: 'approve',
    at: activityDate,
    receipt: {
      id: 'review-batch',
      actor: activityActor,
      items: [
        { id: 'a', bookId: 'work', before: 1, after: 2, outcome: 'applied' },
        { id: 'b', bookId: 'work', before: 3, outcome: 'conflict' },
        { id: 'c', bookId: 'personal', before: 4, outcome: 'denied' },
      ],
    },
  },
  {
    action: 'undo',
    at: activityDate,
    receipt: {
      id: 'review-batch',
      actor: activityActor,
      items: [{ id: 'a', bookId: 'work', before: 2, after: 3, outcome: 'undone' }],
    },
  },
  {
    action: 'direct',
    at: activityDate,
    receipt: {
      id: 'partial',
      actor: activityActor,
      operation: 'notes.update',
      outcome: 'partial',
      error: 'E_STORAGE_FULL',
      commits: [
        { kind: 'note', noteId: 'a', source: 'work', target: 'personal', before: 3, after: 4 },
      ],
    },
  },
  {
    action: 'direct',
    at: activityDate,
    receipt: {
      id: 'clean',
      actor: activityActor,
      operation: 'notes.update',
      outcome: 'unchanged',
      commits: [],
    },
  },
]

async function activityFixture(entries = activityEntries) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const core = {
    agentOperationHistory: vi.fn<() => Promise<AgentOperation[]>>(async () => entries),
  }
  const notes = [
    { id: 'a', title: 'First' },
    { id: 'b', title: 'Second' },
    { id: 'c', title: 'Third' },
  ]
  const books = [
    { id: 'work', name: 'Office' },
    { id: 'personal', name: 'Home' },
  ]
  const render = async (list: typeof notes) =>
    act(async () =>
      root.render(<AgentHistoryDialog core={core} notes={list} books={books} onClose={() => {}} />),
    )
  await render(notes)
  return {
    host,
    core,
    render,
    rows: () => [...host.querySelectorAll('details')],
    search: (text: string) =>
      act(() => {
        const input = host.querySelector<HTMLInputElement>('input[type=search]')!
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }),
    filter: (kind: string) =>
      act(() => {
        const select = host.querySelector('select')!
        select.value = kind
        select.dispatchEvent(new Event('change', { bubbles: true }))
      }),
    close: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

it('surfaces partial writes and unresolved review items in the summary and narrows to those items', async () => {
  const f = await activityFixture()
  try {
    expect(f.rows()[0]!.querySelector('summary')!.textContent).toContain('2 of 3 need attention')
    f.filter('issues')
    expect(f.rows()).toHaveLength(2)
    expect(f.rows()[0]!.textContent).not.toContain('First')
    expect(f.rows()[0]!.textContent).toContain('Second')
    expect(f.rows()[0]!.textContent).toContain('Third')
    expect(f.rows()[1]!.textContent).toContain('E_STORAGE_FULL')
    expect(f.rows()[1]!.textContent).toContain('Office → Home')
    f.search('proofreader 2026-09-04 office')
    expect(f.rows()[0]!.textContent).not.toContain('Third')
    f.search('storage_full')
    expect(f.rows()).toHaveLength(1)
    expect(f.rows()[0]!.textContent).toContain('partial')
    expect(f.core.agentOperationHistory).toHaveBeenCalledTimes(1)
  } finally {
    f.close()
  }
})

it('searches only displayed names and receipt data and keeps terms on one item', async () => {
  const f = await activityFixture()
  try {
    f.filter('approve')
    f.search('second home')
    expect(f.rows()).toHaveLength(0)
    expect(f.host.textContent).toContain('No matching')
    f.search('review-batch second Office')
    expect(f.rows()).toHaveLength(1)
    await f.render([{ id: 'b', title: 'Renamed' }])
    expect(f.rows()).toHaveLength(0)
    f.search('renamed')
    expect(f.rows()).toHaveLength(1)
    f.search('private-process')
    expect(f.rows()).toHaveLength(0)
    f.search('private-session')
    expect(f.rows()).toHaveLength(0)
    f.search('')
    f.filter('undo')
    expect(f.rows()).toHaveLength(1)
    expect(f.rows()[0]!.textContent).toContain('Undone')
    expect(f.rows()[0]!.querySelector('summary')!.tabIndex).toBe(0)
  } finally {
    f.close()
  }
})

it('keeps large batches collapsed without mounting thousands of paragraphs and finds a hidden item', async () => {
  const entries = Array.from({ length: 100 }, (_, batch): AgentOperation => ({
    action: 'approve',
    at: activityDate,
    receipt: {
      id: 'batch-' + batch,
      actor: activityActor,
      items: Array.from({ length: 50 }, (_value, item) => ({
        id: 'note-' + batch + '-' + item,
        bookId: 'work',
        before: 1,
        after: 2,
        outcome: 'applied',
      })),
    },
  }))
  const f = await activityFixture(entries)
  try {
    expect(f.rows()).toHaveLength(100)
    expect(f.host.querySelectorAll('details p').length).toBeLessThan(100)
    const row = f.rows()[0]!
    await act(async () => {
      row.open = true
      row.dispatchEvent(new Event('toggle'))
    })
    expect(row.querySelectorAll('p')).toHaveLength(50)
    f.search('note-99-49')
    expect(f.rows()).toHaveLength(1)
    expect(f.rows()[0]!.textContent).toContain('note-99-49')
    expect(f.rows()[0]!.textContent).not.toContain('note-99-48')
  } finally {
    f.close()
  }
})

it('refreshes this session in place, keeping active filters and hiding the previous result while pending', async () => {
  const f = await activityFixture()
  try {
    f.filter('issues')
    f.search('second')
    expect(f.rows()).toHaveLength(1)
    let release!: (result: AgentOperation[]) => void
    f.core.agentOperationHistory.mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
    const refresh = [...f.host.querySelectorAll('button')].find(
      (button) => button.textContent === 'Refresh',
    )!
    act(() => refresh.click())
    expect(refresh.disabled).toBe(true)
    expect(f.rows()).toHaveLength(0)
    await act(async () => release(activityEntries.slice(1)))
    expect(f.host.querySelector('select')!.value).toBe('issues')
    expect(f.host.querySelector('input')!.value).toBe('second')
    expect(f.rows()).toHaveLength(0)
    expect(f.host.textContent).toContain('No matching')
    expect(refresh.disabled).toBe(false)
  } finally {
    f.close()
  }
})
