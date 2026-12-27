// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { gallerySettingsStore, defaultGallery } from './gallerySettings'
import type { CardPreviewLoader } from './galleryPreviews'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { NoteSummary, TagRecord, TaskProgress } from '../../core'
import { GalleryCard, NoteGallery } from './NoteGallery'

const now = Date.UTC(2026, 9, 10, 12)

const note: NoteSummary = {
  id: 'n1',
  title: 'Garden plan',
  createdAt: now - 60_000,
  updatedAt: now - 7 * 60_000,
  bodyVersion: 1,
  bookId: null,
  status: 'active',
  pinned: true,
  tagIds: ['t1'],
}

const tags = new Map([['t1', { id: 't1', name: 'home', color: 'blue' } as TagRecord]])

const noop = () => {}
const events = {
  setCard: () => noop,
  click: noop,
  dragStart: noop,
  keyDown: noop,
  contextMenu: noop,
}

function option(
  over: Partial<NoteSummary> = {},
  headline?: string,
  tasks?: TaskProgress,
  titlesOnly = false,
): HTMLElement {
  document.body.innerHTML = renderToStaticMarkup(
    <ul>
      <GalleryCard
        note={{ ...note, ...over }}
        start={0}
        top={0}
        position={1}
        setSize={1}
        selected={false}
        tabbable
        tags={tags}
        changedBy={undefined}
        headline={headline}
        tasks={tasks}
        preview={undefined}
        titlesOnly={titlesOnly}
        draggable
        dragging={false}
        menu={false}
        now={now}
        locale="en"
        dates="relative"
        events={events}
      />
    </ul>,
  )
  return document.querySelector<HTMLElement>('[role="option"]')!
}

/** The option's name from its content: its text, without what is hidden from assistive technology, and image labels. */
function nameFromContent(el: Element): string {
  if (el.getAttribute('aria-hidden') === 'true') return ''
  if (el.getAttribute('role') === 'img') return ` ${el.getAttribute('aria-label') ?? ''} `
  return [...el.childNodes]
    .map((child) => (child instanceof Element ? nameFromContent(child) : (child.textContent ?? '')))
    .join(' ')
}

const spoken = (el: Element) => nameFromContent(el).replace(/\s+/g, ' ').trim()

describe('a gallery card for assistive technology', () => {
  it('is named by its content, so the caption is read, not only the title', () => {
    expect(option().hasAttribute('aria-label')).toBe(false)
  })

  it('reads the title first, then the pin, the status, the time and the tags, once each', () => {
    expect(spoken(option())).toBe('Garden plan Pinned Active 7 min ago Tags: home')
  })

  it('reads the task progress after the time', () => {
    expect(spoken(option({}, undefined, { done: 3, total: 8 }))).toBe(
      'Garden plan Pinned Active 7 min ago 3 of 8 tasks done Tags: home',
    )
  })

  it('reads the headline for a note without a title', () => {
    expect(spoken(option({ title: '' }, 'First line'))).toMatch(/^First line /)
  })
})

it('shows the available first line while a page thumbnail is still loading', () => {
  expect(
    option({ title: '' }, 'First line').querySelector('.gallery-sheet .gallery-headline')
      ?.textContent,
  ).toBe('First line')
})

it('keeps the first line distinguishable from an actual note title during loading', () => {
  const pending = option({ title: '' }, 'Draft')
  expect(pending.querySelector('.gallery-sheet .note-title')).toBeNull()
  expect(pending.querySelector('.gallery-sheet')?.textContent).toContain('Draft')
})

it('keeps cards named in title mode without a thumbnail DOM', () => {
  const card = option({ title: '' }, 'First line', undefined, true)
  expect(card.querySelector('.gallery-heading')?.textContent).toBe('First line')
  expect(card.querySelector('.gallery-thumb')).toBeNull()
  expect(spoken(card)).toMatch(/^First line Pinned Active/)
})

it('skips all thumbnail generation in title mode, including a temporary search inside the view', async () => {
  const storage = gallerySettingsStore(localStorage)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(790)
  const previews = vi.fn<CardPreviewLoader>(async () => ({}))
  const notes = Array.from({ length: 10000 }, (_, i) => ({ ...note, id: 'n' + i }))
  const app = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  app.IS_REACT_ACT_ENVIRONMENT = true
  storage.save('all|', { size: 'compact', previews: false })
  try {
    await act(async () =>
      root.render(
        <NoteGallery
          view="search|transient"
          preferenceView="all|"
          title="Results"
          onCreate={undefined}
          notes={notes}
          tags={tags}
          fittedWidth={790}
          selected={undefined}
          onSelect={noop}
          selection={undefined}
          onSelection={noop}
          previews={previews}
          draggable
        />,
      ),
    )
    await act(async () => host.querySelector('.gallery-scroll')?.dispatchEvent(new Event('scroll')))
    expect(previews).not.toHaveBeenCalled()
    expect(host.querySelector('.gallery-heading')).not.toBeNull()
    expect(host.querySelectorAll('.gallery-card').length).toBeLessThan(80)
    expect(host.querySelector('.gallery-options')?.textContent).toContain('Titles Only')
  } finally {
    act(() => root.unmount())
    width.mockRestore()
    host.remove()
    storage.save('all|', defaultGallery)
  }
})
