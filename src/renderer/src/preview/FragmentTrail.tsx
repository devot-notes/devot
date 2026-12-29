import { useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { fragmentId } from '../../../core/preview/headingIds'
import { t } from '../i18n'
import { Icon } from '../icons/Icon'

interface Place {
  top: number
  inset: number | null
  // Never keep a detached chunk of a long preview alive for a return link.
  link: WeakRef<HTMLAnchorElement>
}

interface Trail {
  noteId: string | undefined
  parent: HTMLElement
  places: Place[]
}

function target(pane: HTMLElement, fragment: string, footnote: boolean) {
  if (fragment === '') return pane
  const find = (id: string) => pane.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)
  return find(fragmentId(fragment, footnote ? undefined : (candidate) => !!find(candidate)))
}

function inset(link: HTMLElement, pane: HTMLElement) {
  const rect = link.getBoundingClientRect()
  return rect.height ? rect.top - pane.getBoundingClientRect().top : null
}

export function useFragmentTrail(noteId: string | undefined, frame: RefObject<HTMLElement | null>) {
  const [trail, setTrail] = useState<Trail>()
  if (trail && trail.noteId !== noteId) setTrail(undefined)

  const follow = (link: HTMLAnchorElement, fragment: string, partial = false) => {
    const pane = frame.current
    if (!pane) return false
    const footnote = link.matches('[data-footnote-ref], [data-footnote-backref]')
    const destination = target(pane, fragment, footnote)
    if (!destination) return false
    const top = pane.scrollTop
    if (partial && destination !== pane) {
      // A near-end target would clamp the scroll to the bottom of the partial build.
      const y =
        top +
        destination.getBoundingClientRect().top -
        pane.getBoundingClientRect().top -
        pane.clientTop
      if (y + pane.clientHeight > pane.scrollHeight) return false
    }
    const parent = pane.parentElement
    const offset = inset(link, pane)
    if (destination === pane) pane.scrollTo({ top: 0, behavior: 'instant' })
    else destination.scrollIntoView({ block: 'start' })
    // Continue tabbing from the section, not the start of the article.
    const heading = document.activeElement === link && destination instanceof HTMLHeadingElement
    if (heading) {
      if (!destination.hasAttribute('tabindex')) {
        destination.tabIndex = -1
        destination.addEventListener('blur', () => destination.removeAttribute('tabindex'), {
          once: true,
        })
      }
      destination.focus({ preventScroll: true })
    }
    // Footnotes already have explicit return links. Other jumps should be reversible.
    if (!footnote && parent?.classList.contains('panes') && (heading || pane.scrollTop !== top)) {
      const place = { top, inset: offset, link: new WeakRef(link) }
      setTrail((before) => ({
        noteId,
        parent,
        places: [...(before?.places.slice(-15) ?? []), place],
      }))
      if (!heading) pane.focus({ preventScroll: true })
    }
    return true
  }

  const back = () => {
    const pane = frame.current
    const place = trail?.places.at(-1)
    if (!pane || !trail || !place || trail.noteId !== noteId) return false
    const link = place.link.deref()
    if (link && pane.contains(link)) {
      // Images and diagrams above the link may have changed height since the jump.
      const now = inset(link, pane)
      const top =
        place.inset === null || now === null ? place.top : pane.scrollTop + now - place.inset
      pane.scrollTo({ top, behavior: 'instant' })
      link.focus({ preventScroll: true })
    } else {
      pane.scrollTo({ top: place.top, behavior: 'instant' })
      pane.focus({ preventScroll: true })
    }
    setTrail(trail.places.length > 1 ? { ...trail, places: trail.places.slice(0, -1) } : undefined)
    return true
  }

  // The control shares the preview's grid cell, outside the article and its select-all range.
  const control =
    trail && trail.noteId === noteId
      ? createPortal(
          <div
            className="preview-return"
            data-find-skip=""
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.stopPropagation()
                back()
              }
            }}
          >
            <button type="button" className="button" aria-keyshortcuts="Escape" onClick={back}>
              <Icon name="nav.back" size="sm" />
              {t('preview.backToLink')}
            </button>
            <button
              type="button"
              className="button"
              aria-label={t('notice.dismiss')}
              onClick={() => {
                setTrail(undefined)
                frame.current?.focus({ preventScroll: true })
              }}
            >
              <Icon name="tag.remove" size="sm" />
            </button>
          </div>,
          trail.parent,
        )
      : null

  return { follow, back, control }
}
