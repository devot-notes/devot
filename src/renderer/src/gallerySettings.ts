import { useMemo, useState } from 'react'
import { isGalleryView } from './lastState'
import { localStore, type KeyValue } from './localStore'
import { useContextMenu, type MenuGroups } from './contextMenu'

export type GallerySize = 'compact' | 'regular' | 'large'
interface GallerySettings {
  size: GallerySize
  previews: boolean
}
export const defaultGallery: GallerySettings = { size: 'regular', previews: true }

export function gallerySettingsStore(storage: KeyValue | undefined) {
  const key = (view: string) => 'devot.gallery.view.' + view
  return {
    load(view: string): GallerySettings {
      if (!isGalleryView(view)) return defaultGallery
      try {
        const value = storage?.getItem(key(view))
        if (!value) return defaultGallery
        const [size, mode] = value.split('|')
        if (size !== 'compact' && size !== 'regular' && size !== 'large') return defaultGallery
        return { size, previews: mode !== 'titles' }
      } catch {
        return defaultGallery
      }
    },
    save(view: string, options: GallerySettings) {
      if (!isGalleryView(view)) return
      try {
        if (options.size === 'regular' && options.previews) storage?.removeItem(key(view))
        else
          storage?.setItem(key(view), options.size + '|' + (options.previews ? 'pages' : 'titles'))
      } catch {
        console.warn('W_GALLERY_SETTINGS_SAVE_FAILED')
      }
    },
  }
}

type Choice = GallerySize | 'previews'
type Target = { view: string; options: GallerySettings }
const menu: MenuGroups<Choice, Target> = [
  [
    {
      action: 'compact',
      label: 'gallery.compact',
      checked: (target) => target.options.size === 'compact',
    },
    {
      action: 'regular',
      label: 'gallery.regular',
      checked: (target) => target.options.size === 'regular',
    },
    {
      action: 'large',
      label: 'gallery.large',
      checked: (target) => target.options.size === 'large',
    },
  ],
  [{ action: 'previews', label: 'gallery.previews', checked: (target) => target.options.previews }],
]

export function useGallerySettings(view: string) {
  const store = useMemo(() => gallerySettingsStore(localStore()), [])
  const initial = useMemo(() => store.load(view), [store, view])
  const [chosen, choose] = useState<Target>()
  const options = chosen?.view === view ? chosen.options : initial
  const show = useContextMenu('galleryOptions', menu, (action, target) => {
    if (target.view !== view) return
    const next =
      action === 'previews'
        ? { ...options, previews: !options.previews }
        : { ...options, size: action }
    choose({ view, options: next })
    store.save(view, next)
  })
  return {
    options,
    open: (anchor: HTMLElement) => {
      const box = anchor.getBoundingClientRect()
      void show({ view, options }, { x: box.left, y: box.bottom })
    },
  }
}
