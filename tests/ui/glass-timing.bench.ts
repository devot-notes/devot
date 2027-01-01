import { expect, openApp, test } from './fixtures'
import { watchKeys, type ViewLike } from './keystrokes'
import { longNote } from './longNote'

const text = longNote(200_000)
const at = text.indexOf('A paragraph of prose', text.length / 2) + 2
const keys = 'abcdefghijklmnopqrstuvwxyzabcd'
const group = '.toolbar .tool, .toolbar .segmented, .toolbar .trail-history'
// Offset opposite orders to expose process warm-up and drift. B changes only toolbar filtering.
for (const [i, variant] of [...'ABBABAAB'].entries()) {
  test('toolbar diagnostic ' + i + ' ' + variant, async ({ page }, info) => {
    await openApp(page)
    const button = page.getByRole('button', { name: 'New Note', exact: true })
    await expect(button).toBeVisible()
    await button.click()
    const body = page.getByRole('textbox', { name: 'Note body' })
    await body.click()
    await page.keyboard.insertText('x')
    await body.evaluate((el, contents) => {
      const view = (el as unknown as { cmTile: { view: ViewLike } }).cmTile.view
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: contents } })
    }, text)
    // Match the parse/save and keystroke cadence in long-note-typing.spec.ts.
    await page.waitForTimeout(3000)
    await body.evaluate((el, anchor) => {
      const view = (el as unknown as { cmTile: { view: ViewLike } }).cmTile.view
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    }, at)
    await page.waitForTimeout(500)
    const geometry = () =>
      page.locator(group + ', .sidebar, .editor-scroll').evaluateAll((els) =>
        els.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return [x, y, width, height]
        }),
      )
    const before = await geometry()
    if (variant === 'B')
      await page.addStyleTag({
        content: group + '{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
      })
    await page.waitForTimeout(300)
    expect(await geometry()).toEqual(before)
    const filters = await page.evaluate((selector) => {
      const nodes = Array.from(document.querySelectorAll('*')).filter((el) => {
        const f =
          getComputedStyle(el).backdropFilter ||
          getComputedStyle(el).getPropertyValue('-webkit-backdrop-filter')
        return f && f !== 'none' && el.getBoundingClientRect().width > 0
      })
      return nodes.map((el) => {
        const { width, height } = el.getBoundingClientRect()
        return {
          name: el.getAttribute('class'),
          area: width * height,
          target: el.matches(selector),
          nested: nodes.some((n) => n !== el && n.contains(el)),
        }
      })
    }, group)
    if (i < 2) await page.screenshot({ path: info.outputPath(variant + '.png') })
    expect(filters.some((f) => f.target)).toBe(variant === 'A')
    await watchKeys(body)
    for (const k of keys) {
      await page.keyboard.press(k)
      await page.waitForTimeout(50)
    }
    await expect.poll(() => page.evaluate(() => window.devotKeys.length)).toBe(keys.length)
    const times = await page.evaluate(() => window.devotKeys)
    const scroll = await page.locator('.editor-scroll').evaluate(async (el) => {
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
      const origin = el.scrollTop
      const elapsed: number[] = []
      let last = await frame()
      for (let step = 1; step <= 80; step++) {
        el.scrollTop = origin + (step <= 40 ? step : 80 - step) * 20
        const now = await frame()
        elapsed.push(now - last)
        last = now
        if (step === 40 && el.scrollTop <= origin) throw Error('no scroll')
      }
      return elapsed
    })
    const ok = await body.evaluate(
      (el, value) =>
        (el as unknown as { cmTile: { view: ViewLike } }).cmTile.view.state.doc.toString() ===
        value,
      text.slice(0, at) + keys + text.slice(at),
    )
    expect(ok).toBe(true)
    // Raw samples retain outliers and unsuccessful runs must be reported separately.
    console.log(
      'GLASS_SAMPLE ' + JSON.stringify({ i, variant, chars: text.length, filters, times, scroll }),
    )
  })
}
