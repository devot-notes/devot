import { expect, it } from 'vitest'
import { loadGlobalGraphSettings, saveGlobalGraphSettings } from './settings'

it('keeps saved group IDs and palette names only, including after a restart', () => {
  const id = '019a0000-0000-7000-8000-000000000001'
  let text = JSON.stringify({
    groupColors: {
      [id]: 'red',
      '019a0000-0000-7000-8000-000000000002': 'not-a-color',
      bad: 'orange',
    },
  })
  const getItem = () => text
  const loaded = loadGlobalGraphSettings({ getItem })
  expect(loaded.groupColors).toEqual({ [id]: 'red' })
  saveGlobalGraphSettings(loaded, {
    setItem: (_, value) => {
      text = value
    },
  })
  expect(loadGlobalGraphSettings({ getItem })).toEqual(loaded)
})
