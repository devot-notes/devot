import { it, expect } from 'vitest'
import { memoryStorage } from '../../../tests/support/local-storage'
import { gallerySettingsStore, defaultGallery } from './gallerySettings'

it('remembers gallery size and title mode per stable library or saved view only', () => {
  const storage = memoryStorage()
  const prefs = gallerySettingsStore(storage)
  const first = 'saved:019a0000-0000-7000-8000-000000000001'
  const other = 'saved:019a0000-0000-7000-8000-000000000002'
  const options = { size: 'compact', previews: false } as const
  prefs.save(first, options)
  prefs.save('all|', { ...options, size: 'large' })
  prefs.save('search|private phrase', options)
  prefs.save('saved:not an id', options)
  expect(prefs.load(first)).toEqual(options)
  expect(prefs.load(other)).toEqual(defaultGallery)
  expect(prefs.load('all|')).toEqual({ ...options, size: 'large' })
  expect(JSON.stringify([...storage.items])).not.toContain('private phrase')
  expect(JSON.stringify([...storage.items])).not.toContain('not an id')
  prefs.save(first, defaultGallery)
  expect(prefs.load(first)).toEqual(defaultGallery)
})

it('recovers from invalid preferences or denied storage', () => {
  const storage = memoryStorage()
  const prefs = gallerySettingsStore(storage)
  prefs.save('all|', { size: 'compact', previews: false })
  for (const key of storage.items.keys()) storage.setItem(key, '{bad json')
  expect(prefs.load('all|')).toEqual(defaultGallery)
  expect(gallerySettingsStore(undefined).load('all|')).toEqual(defaultGallery)
})
