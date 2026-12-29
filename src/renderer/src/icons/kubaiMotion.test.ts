// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import folder from 'kubai-icons/icons/folder'
import { installKubaiMotion } from './kubaiMotion'

const hover = vi.hoisted(() => vi.fn<(on: boolean, instant: boolean) => void>())
vi.mock('kubai-icons/runtime', async (original) => ({
  ...(await original<typeof import('kubai-icons/runtime')>()),
  animate: () => ({ hover }),
}))

const button = document.createElement('button')
button.innerHTML = '<svg class="icon-kubai" data-kubai="folder"></svg>'
const enter = () => button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
const leave = () => button.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))

afterEach(() => {
  button.remove()
  button.disabled = false
  delete document.documentElement.dataset['motion']
  vi.restoreAllMocks()
  hover.mockClear()
})

it('plays from the whole control and stays active until pointer and keyboard both leave', () => {
  document.body.append(button)
  const stop = installKubaiMotion(document, { folder })
  try {
    enter()
    expect(hover).toHaveBeenLastCalledWith(true, false)
    const matches = button.matches.bind(button)
    vi.spyOn(button, 'matches').mockImplementation((s) => s === ':focus-visible' || matches(s))
    button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    leave()
    expect(hover).toHaveBeenLastCalledWith(true, false)
    button.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    expect(hover).toHaveBeenLastCalledWith(false, false)
  } finally {
    stop()
  }
})

it('leaves disabled and reduced-motion controls still and stops listening on cleanup', () => {
  document.body.append(button)
  const stop = installKubaiMotion(document, { folder })
  button.disabled = true
  enter()
  button.disabled = false
  document.documentElement.dataset['motion'] = 'reduced'
  enter()
  stop()
  document.documentElement.dataset['motion'] = 'full'
  enter()
  expect(hover).not.toHaveBeenCalled()
})
