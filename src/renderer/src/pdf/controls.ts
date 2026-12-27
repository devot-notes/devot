import { clamp } from '../../../core/clamp'

export function pageBox(
  width: number,
  height: number,
  paperWidth: number,
  paperHeight: number,
  zoom: number,
) {
  if (!(width > 0 && height > 0 && paperWidth > 0 && paperHeight > 0)) return undefined
  const ratio = Math.min(width / paperWidth, height / paperHeight) * zoom
  return { width: Math.floor(paperWidth * ratio), height: Math.floor(paperHeight * ratio) }
}

const ZOOMS = [1, 1.25, 1.5, 2, 3, 4]
export function zoomStep(current: number, delta: 1 | -1) {
  return ZOOMS[clamp(ZOOMS.indexOf(current) + delta, 0, ZOOMS.length - 1)]!
}

export function pageDestination(text: string, pages: number) {
  const input = text.trim()
  if (!/^\d+$/.test(input)) return undefined
  const n = Number(input)
  return n > 0 && n <= pages ? n : undefined
}
