// Aim for Devot's default contrast on the same grounds, capped at WCAG AAA for text.
// Keep readable colors intact. For faint text, increase opacity first, then adjust lightness
// in OKLCH only when necessary. Opposing backgrounds can make a common floor impossible.
import {
  composite,
  contrastRatio,
  parseColor,
  readableOn,
  toHex,
  type Rgb,
  type Rgba,
} from './contrast'
import type { Appearance } from './appearance'
import { dark, light } from './tokens'
import { clamp } from '../../../core/clamp'

type Tokens = Readonly<Record<string, string>>

const AA = 4.5
const AAA = 7
/** Colored text (syntax, alerts) stops sooner, so a theme's palette is not washed toward white or black. */
const COLORED = 6

/** Text drawn on the app's surfaces, on a selected row and on the editor's active line. */
const TEXT = [
  'text-primary',
  'text-editor',
  'text-secondary',
  'text-tertiary',
  'text-hover',
  'text-selected',
  'accent-text',
]
const TEXT_GROUPS = ['syntax-', 'alert-']

/** Fills that mark a selection or a control: each stands out from the surfaces it lies on. */
const FILLS = [
  'fill-row-selected',
  'fill-row-selected-unemphasized',
  'fill-row-selected-inactive',
  'fill-segment-on',
  'fill-track',
  'editor-active-line',
]

const SURFACES = ['surface-list', 'surface-editor', 'surface-sidebar-opaque']

const named = (tokens: Tokens): Record<string, string> =>
  Object.fromEntries(
    Object.entries(tokens)
      .filter(([key]) => key.startsWith('color.'))
      .map(([key, value]) => [key.slice('color.'.length).replaceAll('.', '-'), value]),
  )

const BASE: Record<Appearance, Record<string, string>> = { light: named(light), dark: named(dark) }

function read(value: string | undefined): Rgba | undefined {
  if (value === undefined) return undefined
  try {
    return parseColor(value)
  } catch {
    return undefined
  }
}

const isColored = (name: string) => TEXT_GROUPS.some((group) => name.startsWith(group))

const textTokens = (tokens: Record<string, string>) => [
  ...TEXT.filter((name) => name in tokens),
  ...Object.keys(tokens).filter((name) => TEXT_GROUPS.some((group) => name.startsWith(group))),
]

// A theme can supply alpha even for normally solid surfaces. Model the window over
// the appearance's default window before painting the surface, its overlay and the text.
function paintedSurfaces(tokens: Tokens, defaultWindow: Rgb) {
  const windowColor = read(tokens['surface-window'])
  const behind = windowColor ? composite(windowColor, defaultWindow) : defaultWindow
  const paint = (name: string) => {
    const color = read(tokens[name])
    return color ? [composite(color, behind)] : []
  }
  return { all: SURFACES.flatMap(paint), editor: paint('surface-editor') }
}

type Surfaces = ReturnType<typeof paintedSurfaces>

/** The grounds text sits on: the surfaces, a selected row over them, and the editor's active line. */
function grounds(tokens: Tokens, { all, editor }: Surfaces): Rgb[] {
  const row = read(tokens['fill-row-selected-unemphasized'])
  const line = read(tokens['editor-active-line'])
  return [
    ...all,
    ...(row ? all.map((s) => composite(row, s)) : []),
    ...(line ? editor.map((s) => composite(line, s)) : []),
  ]
}

const toLinear = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const fromLinear = (v: number) =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055)

type Lch = [number, number, number]

function toLch([r, g, b]: Rgb): Lch {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)]
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), Math.atan2(B, A)]
}

/** The sRGB color, or undefined outside the gamut. */
function srgb([L, C, h]: Lch): Rgb | undefined {
  const [A, B] = [C * Math.cos(h), C * Math.sin(h)]
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  if (linear.some((v) => v < -1e-4 || v > 1 + 1e-4)) return undefined
  return linear.map((v) => Math.round(fromLinear(clamp(v, 0, 1)))) as Rgb
}

/** At lightness `L`, the most colorful in-gamut color of the hue, no more colorful than `C`. */
function atLightness(L: number, C: number, h: number): Rgb {
  let [lo, hi] = [0, C]
  if (srgb([L, C, h])) return srgb([L, C, h])!
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (srgb([L, mid, h])) lo = mid
    else hi = mid
  }
  return srgb([L, lo, h]) ?? (srgb([L, 0, h]) as Rgb)
}

/** `color` made lighter (or darker) in OKLCH just until it reaches `target` on every ground. */
function readableKeepingHue(
  color: Rgb,
  backgrounds: Rgb[],
  direction: 'darker' | 'lighter',
  target: number,
): Rgb {
  const [L, C, h] = toLch(color)
  const reaches = (l: number) => worst(atLightness(l, C, h), backgrounds) >= target
  let [near, far] = direction === 'lighter' ? [L, 1] : [L, 0]
  if (!reaches(far)) return readableOn(color, backgrounds, direction, target)
  for (let i = 0; i < 24; i++) {
    const mid = (near + far) / 2
    if (reaches(mid)) far = mid
    else near = mid
  }
  return atLightness(far, C, h)
}

const worst = (color: Rgb, backgrounds: Rgb[]) =>
  Math.min(...backgrounds.map((b) => contrastRatio(color, b)))

function standsOut(color: Rgba, backgrounds: Rgb[]): number {
  if (color.alpha === 1) return worst(color.rgb, backgrounds)
  return Math.min(...backgrounds.map((bg) => contrastRatio(composite(color, bg), bg)))
}

/** When opaque ink passes, find a passing alpha byte so hex serialization cannot round it down. */
function textOpacity(ink: Rgba, backgrounds: Rgb[], floor: number): number {
  let low = Math.floor(ink.alpha * 255)
  let high = 255
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (standsOut({ rgb: ink.rgb, alpha: mid / 255 }, backgrounds) >= floor) high = mid
    else low = mid
  }
  return high / 255
}

/** The fill's own color at the least opacity that stands out `floor` from every surface, or opaque. */
function fillFor(fill: Rgba, surfaces: Rgb[], floor: number): Rgba {
  if (standsOut(fill, surfaces) >= floor) return fill
  for (let alpha = Math.ceil(fill.alpha * 100) + 1; alpha <= 100; alpha++) {
    const next = { rgb: fill.rgb, alpha: alpha / 100 }
    if (standsOut(next, surfaces) >= floor) return next
  }
  return { rgb: fill.rgb, alpha: 1 }
}

const surfacesOf = (surfaces: Surfaces, fill: string) =>
  fill === 'editor-active-line' ? surfaces.editor : surfaces.all

const hex = (color: Rgba) => toHex(color.rgb, color.alpha)

/** Include adjusted text and selection colors even when the theme inherited those tokens. */
export function legibleColors(colors: Tokens, appearance: Appearance): Record<string, string> {
  const base = BASE[appearance]
  const out: Record<string, string> = { ...colors }
  const palette = { ...base, ...colors }
  const defaultWindow = parseColor(base['surface-window']!).rgb
  const baseSurfaces = paintedSurfaces(base, defaultWindow)
  const ownSurfaces = paintedSurfaces(palette, defaultWindow)

  for (const name of FILLS) {
    const own = read(palette[name])
    const devot = read(base[name])
    if (!own || !devot) continue
    const floor = standsOut(devot, surfacesOf(baseSurfaces, name))
    const next = fillFor(own, surfacesOf(ownSurfaces, name), floor)
    if (next !== own) out[name] = hex(next)
  }

  const adjusted = { ...base, ...out }
  const devotGrounds = grounds(base, baseSurfaces)
  const ownGrounds = grounds(adjusted, ownSurfaces)
  if (ownGrounds.length === 0) return out
  const direction = appearance === 'dark' ? 'lighter' : 'darker'
  for (const name of textTokens(adjusted)) {
    const own = read(adjusted[name])
    const devot = read(base[name])
    if (!own) continue
    const cap = isColored(name) ? COLORED : AAA
    const floor = Math.min(cap, devot ? standsOut(devot, devotGrounds) : AA)
    if (standsOut(own, ownGrounds) >= floor) continue
    out[name] =
      own.alpha < 1 && worst(own.rgb, ownGrounds) >= floor
        ? toHex(own.rgb, textOpacity(own, ownGrounds, floor))
        : toHex(readableKeepingHue(own.rgb, ownGrounds, direction, floor))
  }

  return out
}
