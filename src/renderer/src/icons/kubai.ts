import { escapeHtml } from '../../../core/escapeHtml'
import catalog from '../../../../design/icons/kubai.json'
import { createStore } from '../store'
import type { IconName } from './symbols'

// The layered set and the remaining line glyphs use different canvases.
export const kubaiViewBox = (content: string) =>
  content.includes('data-n=') ? '0 -3 31 31' : '0 0 24 24'

export const KUBAI_ICONS: Readonly<Partial<Record<IconName, string>>> = catalog.symbols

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
): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" data-kubai="${escapeHtml(glyph)}" viewBox="${kubaiViewBox(content)}" width="${box}" height="${box}" fill="none" overflow="visible" class="${escapeHtml(className)}" aria-hidden="true">${kubaiContent(content, id)}</svg>`
}
