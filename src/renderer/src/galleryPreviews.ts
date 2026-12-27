// Gallery cards' page thumbnails, read from the core for the cards that render
// and kept by note ID and body version (`bodyVersion`) for the window's life, so
// scrolling back or switching the layout again draws them at once.
import type { RootContent } from 'hast'
import { useEffect, useMemo } from 'react'
import type { NoteSummary } from '../../core'
import type { CardLabels } from '../../core/preview/card'
import { errorCode } from '../../core/errors'
import { keepRecent, mergeHeadlines, type CachedHeadline, type HeadlineLoader } from './headlines'
import { t } from './i18n'
import { createStore } from './store'
import { useLocale } from './liveLocale'

export type CardPreview = RootContent[]
export type CardPreviewLoader = HeadlineLoader<CardPreview>

const KEPT = 500
const BATCH = 12
type Thumbnails = ReadonlyMap<string, CachedHeadline<CardPreview>>
const empty = createStore<Thumbnails>(new Map())
const libraries = new WeakMap<CardPreviewLoader, ReturnType<typeof galleryCache>>()

// Rendering Markdown in the core costs more than a summary read. Keep just
// one batch in flight and choose the next one from the latest viewport.
function galleryCache(load: CardPreviewLoader, locale: string) {
  const cache = createStore<Thumbnails>(new Map())
  let wanted: readonly NoteSummary[] | undefined
  let running = false
  async function read() {
    if (running) return
    running = true
    try {
      const failed = new Set<string>()
      for (;;) {
        const notes = wanted
        if (!notes) break
        const at = new Map<string, number>()
        const seen = cache.get()
        for (const note of notes) {
          const cached = seen.get(note.id)
          if ((cached && cached.at >= note.bodyVersion) || failed.has(note.id)) continue
          at.set(note.id, note.bodyVersion)
          if (at.size === BATCH) break
        }
        if (!at.size) break
        const ids = [...at.keys()]
        try {
          const found = await load(ids)
          const all = Object.fromEntries(
            ids.map((id) => [id, Object.hasOwn(found, id) ? found[id]! : []]),
          )
          const next = mergeHeadlines(cache.get(), all, at)
          if (next.size > KEPT) keepRecent(next, KEPT, new Set(notes.map((n) => n.id)))
          cache.set(next)
        } catch (e: unknown) {
          console.warn('W_CARD_PREVIEWS_FAILED', errorCode(e))
          for (const id of ids) failed.add(id)
        }
      }
    } finally {
      running = false
    }
  }
  return {
    cache,
    locale,
    request(notes: readonly NoteSummary[]) {
      wanted = notes
      void read()
      return () => {
        if (wanted === notes) wanted = undefined
      }
    },
  }
}

function cacheFor(load: CardPreviewLoader | undefined, locale: string) {
  if (!load) return
  const known = libraries.get(load)
  if (known?.locale === locale) return known
  const created = galleryCache(load, locale)
  libraries.set(load, created)
  return created
}

export function cardLabels(): CardLabels {
  return {
    diagram: t('gallery.diagram'),
    math: t('gallery.math'),
    embed: t('gallery.embed'),
    image: t('gallery.image'),
    alerts: {
      note: t('alert.note'),
      tip: t('alert.tip'),
      important: t('alert.important'),
      warning: t('alert.warning'),
      caution: t('alert.caution'),
    },
  }
}

/** The thumbnail of each of `notes` (the cards that render) known for its version; the rest are read, and the cards render again when they arrive. */
export function useCardPreviews(
  load: CardPreviewLoader | undefined,
  notes: readonly NoteSummary[],
): ReadonlyMap<string, CardPreview> {
  const locale = useLocale()
  const gallery = useMemo(() => cacheFor(load, locale), [load, locale])
  const seen = (gallery?.cache ?? empty).use()
  useEffect(() => gallery?.request(notes), [gallery, notes])
  return useMemo(() => {
    const shown = new Map<string, CardPreview>()
    for (const n of notes) {
      const known = seen.get(n.id)
      if (known) shown.set(n.id, known.text)
    }
    return shown
  }, [notes, seen])
}
