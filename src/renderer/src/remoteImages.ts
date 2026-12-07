// The sites and notes whose remote images the user loaded while Settings > Preview > Load Images
// from the Web is off. Kept for this window's session only, so a restart asks again.
import { createStore } from './store'

const loaded = createStore<readonly string[]>([])
const loadedNotes = createStore<readonly string[]>([])

export const loadedImageHosts = loaded.get

export function loadImagesFrom(host: string): void {
  if (loaded.get().includes(host)) return
  loaded.set([...loaded.get(), host])
}

export function loadImagesForNote(noteId: string): void {
  if (loadedNotes.get().includes(noteId)) return
  loadedNotes.set([...loadedNotes.get(), noteId])
}

export const onLoadedImageHosts = loaded.subscribe

export const useLoadedImageHosts = loaded.use

export const useLoadedImageNotes = loadedNotes.use

/** For tests: forgets every site and note, as a new session does. */
export function forgetLoadedImageHosts(): void {
  loaded.set([])
  loadedNotes.set([])
}
