import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cssRules } from '../support/css-rules'
import { composite, contrastRatio, parseColor } from '../../src/renderer/src/theme/contrast'
import { light, dark, ivoryLight, ivoryDark } from '../../src/renderer/src/theme/tokens'

const rules = cssRules(readFileSync('src/renderer/src/app.css', 'utf8'))
const token = (selector: string, property = 'color') => {
  const value = rules
    .findLast((rule) => rule.selector.split(', ').includes(selector) && rule.body.has(property))
    ?.body.get(property)
  if (!value) throw new Error('Missing ' + property + ' on ' + selector)
  return value
}

describe.each(Object.entries({ light, dark, ivoryLight, ivoryDark }))(
  'writing contrast in %s',
  (_name, theme) => {
    const colors = new Map(
      Object.entries(theme)
        .filter(([key]) => key.startsWith('color.'))
        .map(([key, value]) => ['var(--' + key.replaceAll('.', '-') + ')', value]),
    )
    const base = parseColor(theme['color.surface.editor']).rgb
    const hover = composite(parseColor(theme['color.fill.tool-hover']), base)
    const track = composite(parseColor(theme['color.fill.track']), base)
    const ink = (selector: string, property = 'color') => {
      const value = token(selector, property)
      return parseColor(colors.get(value) ?? value)
    }
    it('keeps paragraph context legible while still de-emphasizing it', () => {
      const resting = composite(ink('.editor[data-paragraph-focus]', '--writing-context'), base)
      expect(contrastRatio(resting, base)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(resting, base)).toBeLessThan(
        contrastRatio(parseColor(theme['color.text.editor']).rgb, base),
      )
    })
    it.each(['.outline-task-state', '.outline-task-state[data-done]'])(
      'keeps the %s status marks distinct on hover',
      (selector) => {
        expect(contrastRatio(composite(ink(selector), hover), hover)).toBeGreaterThanOrEqual(3)
      },
    )
    it.each(['.outline-path', '.note-info-excerpt'])(
      'keeps %s legible on keyboard focus and hover',
      (selector) => {
        for (const background of [base, hover]) {
          expect(
            contrastRatio(composite(ink(selector), background), background),
          ).toBeGreaterThanOrEqual(4.5)
        }
      },
    )
    it('keeps examples and search prompts readable on filled controls', () => {
      for (const selector of [
        '.outline-filter input::placeholder',
        '.note-info-filter input::placeholder',
      ]) {
        expect(contrastRatio(composite(ink(selector), track), track)).toBeGreaterThanOrEqual(4.5)
      }
      const field = composite(ink('.property-editor textarea', 'background'), track)
      expect(
        contrastRatio(composite(ink('.property-editor textarea::placeholder'), field), field),
      ).toBeGreaterThanOrEqual(4.5)
    })
  },
)

it('does not animate the paragraph context in reduced motion', () => {
  expect(
    token(":root[data-motion='reduced'] .editor[data-paragraph-focus]", '--writing-transition'),
  ).toBe('none')
})
