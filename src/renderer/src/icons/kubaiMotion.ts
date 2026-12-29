import { animate, triggerHost, type KubaiController, type KubaiIconData } from 'kubai-icons/runtime'
import { motionReduced } from '../motionPreference'

// One set of listeners covers React and editor DOM icons. Allocate controllers only on interaction.
export function installKubaiMotion(doc: Document, icons: Readonly<Record<string, KubaiIconData>>) {
  const controllers = new WeakMap<
    Element,
    { player: KubaiController; pointer: boolean; focus: boolean }
  >()
  const update = (event: PointerEvent | FocusEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const pointer = event.type.startsWith('pointer')
    const entering = event.type === 'pointerover' || event.type === 'focusin'
    if ('pointerType' in event && event.pointerType === 'touch') return
    if (entering && (motionReduced() || (!pointer && !target.matches(':focus-visible')))) return
    const host = target.closest(
      'button, a[href], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="switch"], [role="option"], label.choice, [data-kubai-trigger]',
    )
    if (!host || (event.relatedTarget instanceof Node && host.contains(event.relatedTarget))) return
    if (entering && host.matches(':disabled, [aria-disabled="true"]')) return
    for (const svg of host.querySelectorAll('svg.icon-kubai[data-kubai]')) {
      const icon = icons[svg.getAttribute('data-kubai') ?? '']
      if (!icon || (triggerHost(svg, icon, 'auto') !== host && !host.matches('label.choice')))
        continue
      let state = controllers.get(svg)
      if (!state) {
        if (!entering) continue
        state = { player: animate(svg, icon), pointer: false, focus: false }
        controllers.set(svg, state)
      }
      state[pointer ? 'pointer' : 'focus'] = entering
      state.player.hover(state.pointer || state.focus, motionReduced())
    }
  }
  doc.addEventListener('pointerover', update)
  doc.addEventListener('pointerout', update)
  doc.addEventListener('focusin', update)
  doc.addEventListener('focusout', update)
  return () => {
    doc.removeEventListener('pointerover', update)
    doc.removeEventListener('pointerout', update)
    doc.removeEventListener('focusin', update)
    doc.removeEventListener('focusout', update)
  }
}
