import { escapeHtml } from '../../../core/escapeHtml'
import catalog from '../../../../design/icons/kubai.json'
import { createStore } from '../store'
import type { IconName } from './symbols'

// The layered set and the remaining line glyphs use different canvases.
export const kubaiViewBox = (content: string) =>
  content.includes('data-n=') ? '0 -3 31 31' : '0 0 24 24'

export const KUBAI_ICONS: Readonly<Partial<Record<IconName, string>>> = catalog.symbols

// Optical bounds in the layered artwork's 31-unit canvas. The same SVG can
// represent different actions, so keep overrides local to their visual peers.
const compactSquare = '1.5 -1.5 28 28'
const wide = '0 -1.5 31 28'
const pencil = '-2.5 -3.5 34 34'
const opticalBoxes: Partial<Record<IconName, string>> = {
  search: '1 -2.5 30 30',
  'layout.list': '0.5 -2.5 30 30',
  'layout.table': '0.5 -2.5 30 30',
  'layout.board': '-0.5 -1.5 32 28',
  'layout.gallery': '-1 -1.5 33 30',
  'note.new': '-2 -3 33 33',
  'settings.tile.editing': pencil,
  'settings.tile.keyboard': wide,
  'settings.tile.usage': '1 -2 29 29',
  'settings.tile.plugins': '-1 -4 33 33',
  'settings.tile.mirror': wide,
  'settings.tile.preview': '0 -1 31 27',
  'notes.all': '2 -3 27 31',
  'notes.graph': '-1 -3.5 33 33',
  'notes.today': compactSquare,
  'note.today': compactSquare,
  'notes.pinned': '1.5 -3 28 32',
  templates: compactSquare,
  trash: '1 -2 29 29',
  'sidebar.toggle': wide,
  'mode.focus': compactSquare,
  'mode.focus.exit': compactSquare,
  'mode.write': '2 -2 27 29',
  'mode.edit': pencil,
  'mode.split': '1 0 29 25',
  'mode.preview': '0 0 31 25',
  terminal: wide,
  'format.code': wide,
  'format.link': '-2 -5 35 35',
  'format.highlight': '-1.5 -4 35 35',
  'format.bulletList': compactSquare,
  'format.numberedList': compactSquare,
  'format.taskList': compactSquare,
  'format.heading': compactSquare,
  'code.copy': compactSquare,
  'code.copyBlock': compactSquare,
  'table.format': compactSquare,
  'slash.imageFile': '-5 -2 41 30',
  'slash.remoteImage': '-5 -2 41 30',
}

// The line set has its own 24-unit canvas.
export function kubaiOpticalBox(name: IconName) {
  if (name === 'status.active' || name === 'status.onHold' || name === 'status.none')
    return '-1.5 -1.5 27 27'
  return opticalBoxes[name]
}

let loading: Promise<void> | undefined

export type KubaiGlyphs =
  | { phase: 'loading' }
  | { phase: 'ready'; glyphs: Readonly<Record<string, string>> }
  | { phase: 'failed' }

const state = createStore<KubaiGlyphs>({ phase: 'loading' })
const settle = state.set

/** Loads the Kubai glyphs, one chunk taken only when the setting asks for them; a failure is tried again on the next call. */
export function loadKubaiGlyphs(): Promise<void> {
  loading ??= import('./kubaiGlyphs').then(
    (module) => {
      module.installKubaiMotion(document, module.KUBAI_LAYERED)
      settle({ phase: 'ready', glyphs: module.KUBAI_GLYPHS })
    },
    () => {
      loading = undefined
      console.warn('W_KUBAI_GLYPHS_UNAVAILABLE')
      settle({ phase: 'failed' })
    },
  )
  return loading
}

export const kubaiGlyphs = state.get
export const subscribeKubaiGlyphs = state.subscribe

let instances = 0
/** An id for one drawn glyph, so its gradients and filters never resolve to another's. */
export const kubaiInstanceId = () => `kd${(instances++).toString(36)}`

export const kubaiContent = (content: string, id: string) => content.replaceAll('__K__', id)

export function kubaiMarkup(
  glyph: string,
  content: string,
  box: number,
  className: string,
  id: string,
  name?: IconName,
): string {
  const optical = name && kubaiOpticalBox(name)
  return `<svg xmlns="http://www.w3.org/2000/svg" data-kubai="${escapeHtml(glyph)}" viewBox="${optical ?? kubaiViewBox(content)}"${optical ? ' preserveAspectRatio="none"' : ''} width="${box}" height="${box}" fill="none" overflow="visible" class="${escapeHtml(className)}" aria-hidden="true">${kubaiContent(content, id)}</svg>`
}
