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
  const render = (title: string) =>
    root.render(
      <AgentHistoryDialog
        core={core}
        notes={[{ id: 'n', title }]}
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
