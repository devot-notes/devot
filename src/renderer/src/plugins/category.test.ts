import { describe, expect, it } from 'vitest'
import { isThemePlugin } from './category'

describe('theme packages', () => {
  it('groups color-only packages separately without hiding the powers of mixed plugins', () => {
    expect(isThemePlugin({ permissions: ['themes'] })).toBe(true)
    expect(isThemePlugin({ permissions: ['themes', 'commands'] })).toBe(false)
    expect(isThemePlugin({ permissions: ['preview'] })).toBe(false)
    expect(isThemePlugin({ permissions: [] })).toBe(false)
  })
})
