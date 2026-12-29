import { describe, expect, it } from 'vitest'
import { composite, contrastRatio, parseColor, type Rgb } from './contrast'
import { legibleColors } from './themeLegibility'
import { dark, light } from './tokens'

// Measure the same text and ground pairs in plugin and built-in themes.

const rgb = (hex: string) => parseColor(hex).rgb
const ratio = (fg: string, bg: string) => contrastRatio(rgb(fg), rgb(bg))
const paintedContrast = (text: string, grounds: Rgb[]) =>
  Math.min(...grounds.map((bg) => contrastRatio(composite(parseColor(text), bg), bg)))

function defaultGrounds(base: typeof light | typeof dark) {
  const surfaces = [
    rgb(base['color.surface.editor']),
    rgb(base['color.surface.list']),
    rgb(base['color.surface.sidebar-opaque']),
  ]
  const row = parseColor(base['color.fill.row-selected-unemphasized'])
  const line = parseColor(base['color.editor.active-line'])
  return [...surfaces, ...surfaces.map((s) => composite(row, s)), composite(line, surfaces[0]!)]
}

const hueOf = ([r, g, b]: Rgb) => {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return 0
  const d = max - min
  const h =
    max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return h * 60
}

/** A dim third-party dark theme: olive grounds, muted text, faint selections. */
const MUDDY = {
  'surface-list': '#32302f',
  'surface-editor': '#32302f',
  'surface-sidebar-opaque': '#3c3836',
  'text-primary': '#a89984',
  'text-editor': '#a89984',
  'text-secondary': '#7c6f64',
  'text-tertiary': '#665c54',
  'syntax-heading': '#689d6a',
  'syntax-link': '#7c8f72',
  'accent-text': '#83a598',
  'fill-row-selected-unemphasized': '#ebdbb20a',
  'fill-row-selected': '#ebdbb208',
}

describe('legibleColors', () => {
  it("changes nothing in Devot's own theme", () => {
    expect(legibleColors({}, 'dark')).toEqual({})
    expect(legibleColors({}, 'light')).toEqual({})
  })

  it.each([
    { appearance: 'light', base: light, ink: '#000000' },
    { appearance: 'dark', base: dark, ink: '#ffffff' },
  ] as const)(
    'checks painted text on every $appearance ground and preserves readable colors',
    ({ appearance, base, ink }) => {
      const grounds = defaultGrounds(base)
      const colors = {
        'text-editor': ink + '00',
        'text-primary': ink + 'f8',
        'syntax-heading': ink + '10',
        'alert-tip': '#99999908',
      }
      const out = legibleColors(colors, appearance)
      expect(out['text-primary']).toBe(colors['text-primary'])
      for (const [name, token, cap] of [
        ['text-editor', 'color.text.editor', 7],
        ['syntax-heading', 'color.syntax.heading', 6],
        ['alert-tip', 'color.alert.tip', 6],
      ] as const) {
        const floor = Math.min(cap, paintedContrast(base[token], grounds))
        expect(paintedContrast(out[name]!, grounds)).toBeGreaterThanOrEqual(floor)
      }
      // The original ink works at a higher opacity. One alpha byte less must still fail.
      const editor = out['text-editor']!
      expect(editor).toHaveLength(9)
      expect(editor.slice(0, 7)).toBe(ink)
      const previous = (parseInt(editor.slice(7), 16) - 1).toString(16).padStart(2, '0')
      expect(paintedContrast(ink + previous, grounds)).toBeLessThan(7)
      expect(legibleColors(out, appearance)).toEqual(out)
    },
  )

  it('composites a translucent surface over its window before painting the active line and text', () => {
    const colors = {
      'surface-window': '#00000029',
      'surface-editor': '#ffffff40',
      'editor-active-line': '#00000038',
      'text-editor': '#00000030',
    }
    const out = legibleColors(colors, 'light')
    const windowColor = composite(
      parseColor(colors['surface-window']),
      rgb(light['color.surface.window']),
    )
    const surface = composite(parseColor(colors['surface-editor']), windowColor)
    const active = composite(parseColor(out['editor-active-line']!), surface)
    expect(paintedContrast(out['text-editor']!, [active])).toBeGreaterThanOrEqual(7)
  })

  it('retains the existing opaque hue correction when opacity alone cannot restore contrast', () => {
    for (const [appearance, expected] of [
      ['light', '#3f3e3e'],
      ['dark', '#c9c9c8'],
    ] as const) {
      const opaque = legibleColors({ 'text-primary': '#999999' }, appearance)
      const faint = legibleColors({ 'text-primary': '#99999908' }, appearance)
      expect(opaque['text-primary']).toBe(expected)
      expect(faint['text-primary']).toBe(expected)
    }
  })

  it('uses the opaque fallback when black and white surfaces cannot share a 7:1 text color', () => {
    const surfaces = { 'surface-editor': '#000000', 'surface-list': '#ffffff' }
    const opaque = legibleColors({ ...surfaces, 'text-editor': '#777777' }, 'dark')
    const faint = legibleColors({ ...surfaces, 'text-editor': '#77777700' }, 'dark')
    expect(faint['text-editor']).toBe(opaque['text-editor'])
  })

  it('raises every dim text color to the contrast Devot gives it, at least AA, keeping its hue', () => {
    const out = legibleColors(MUDDY, 'dark')
    const editor = out['surface-editor']!
    expect(editor).toBe('#32302f')
    for (const name of ['text-primary', 'text-secondary', 'text-tertiary', 'syntax-heading']) {
      expect(ratio(out[name]!, editor)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(out[name]!, editor)).toBeGreaterThan(
        ratio(MUDDY[name as 'text-primary'], editor),
      )
    }
    expect(ratio(out['text-primary']!, editor)).toBeGreaterThanOrEqual(7)
    expect(
      Math.abs(hueOf(rgb(out['syntax-heading']!)) - hueOf(rgb(MUDDY['syntax-heading']))),
    ).toBeLessThan(6)
  })

  it("lifts a faint selected row until it stands out as much as Devot's own", () => {
    const out = legibleColors(MUDDY, 'dark')
    const stand = (fill: string, ground: string) =>
      contrastRatio(composite(parseColor(fill), rgb(ground)), rgb(ground))
    const devot = Math.min(
      ...['list', 'editor', 'sidebar-opaque'].map((s) =>
        stand(
          dark['color.fill.row-selected-unemphasized'],
          dark[`color.surface.${s}` as 'color.surface.list'],
        ),
      ),
    )
    expect(stand(out['fill-row-selected-unemphasized']!, '#32302f')).toBeGreaterThanOrEqual(
      devot - 0.01,
    )
    expect(out['fill-row-selected-unemphasized']!.slice(0, 7)).toBe('#ebdbb2')
  })

  it('leaves a theme that already reads well as it is', () => {
    const crisp = {
      'surface-list': '#1e1e2e',
      'surface-editor': '#1e1e2e',
      'surface-sidebar-opaque': '#181825',
      'text-primary': '#f5f5ff',
      'syntax-heading': '#f9e2af',
    }
    const out = legibleColors(crisp, 'dark')
    expect(out['text-primary']).toBe('#f5f5ff')
    expect(out['syntax-heading']).toBe('#f9e2af')
  })

  it('darkens in Light Mode', () => {
    const out = legibleColors({ 'text-secondary': '#b0b0b0' }, 'light')
    expect(ratio(out['text-secondary']!, light['color.surface.editor'])).toBeGreaterThanOrEqual(4.5)
    expect(rgb(out['text-secondary']!)[0]).toBeLessThan(0xb0)
  })
})
