// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Preview } from './Preview'
import type { Core } from '../core-client'

vi.mock('./PreviewBody', () => ({
  Preview: ({ markdown }: { markdown: string }) => <article>{markdown}</article>,
}))

it('loads the preview surface on demand and keeps forwarding note changes and empty bodies', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  // A slow worker load must not delay the UI import or block the next note.
  const preparePreview = vi.fn<() => Promise<void>>(() => new Promise(() => {}))
  const core = { preparePreview } as unknown as Core
  const onOpenNote = vi.fn<(id: string) => void>()
  try {
    await act(async () => {
      root.render(
        <StrictMode>
          <Preview core={core} markdown="first" onOpenNote={onOpenNote} />
        </StrictMode>,
      )
      await vi.dynamicImportSettled()
    })
    expect(host.textContent).toBe('first')
    await act(async () => {
      root.render(<Preview core={core} markdown="" onOpenNote={onOpenNote} />)
    })
    expect(host.querySelector('article')?.textContent).toBe('')
    expect(preparePreview).toHaveBeenCalledOnce()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
