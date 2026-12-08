import { useSyncExternalStore } from 'react'
import type { ReadingWidth } from '../../core/editorSettings'
import { noteReadingWidth } from '../../core/readingWidth'
import { useEditorSetting } from './editorSettings'
import type { TextStore } from './textStore'

/**
 * The note's front-matter `width` override, subscribed through `useSyncExternalStore` so the host
 * only re-renders when the override itself changes, never on ordinary typing.
 */
export function useNoteWidthOverride(text: TextStore): ReadingWidth | undefined {
  return useSyncExternalStore(text.subscribe, () => noteReadingWidth(text.get()))
}

/** The reading width in effect for a note: its front-matter override, or the global setting. */
export function useNoteReadingWidth(text: TextStore): ReadingWidth {
  const globalWidth = useEditorSetting('readingWidth')
  return useNoteWidthOverride(text) ?? globalWidth
}
