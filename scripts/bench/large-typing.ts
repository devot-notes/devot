import type { EditorView } from '@codemirror/view'
import type { Page } from '@playwright/test'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createCspServer } from '../serve-csp.ts'
import { largeTypingSample, type LargeTypingSize, type TypingPosition } from './fixtures.ts'
import type { BenchApi } from './page.ts'
import { summarize } from './stats.ts'

export function largeTypingOptions(
  args: readonly string[],
): { size: LargeTypingSize; out: string } | undefined {
  const flag = args.findIndex((arg) => arg.startsWith('--large-typing'))
  if (flag === -1) return undefined
  const size = args[flag + 1]
  if (
    args[flag] !== '--large-typing' ||
    args.lastIndexOf('--large-typing') !== flag ||
    (size !== '250KB' && size !== '1MB' && size !== '5MB')
  )
    throw new Error('Choose --large-typing 250KB, 1MB or 5MB')
  if (args.includes('--search-only'))
    throw new Error('Run the typing and search benchmarks separately')
  const out = args.includes('--out')
    ? args[args.indexOf('--out') + 1]
    : `out/benchmarks/split-${size}-${Date.now()}.json`
  if (!out || out.startsWith('--')) throw new Error('Supply a file after --out')
  if (existsSync(resolve(import.meta.dirname, '../..', out)))
    throw new Error('Use --out to choose a new file for this measurement')
  return { size, out }
}

// A named report can live under the old build path. Only remove a directory we created.
export function typingBuild(parent = tmpdir()) {
  const directory = mkdtempSync(resolve(parent, 'devot-large-typing-'))
  let server: ReturnType<typeof createCspServer> | undefined
  let closed = false
  return {
    directory,
    async serve() {
      if (server || closed) throw new Error('Typing build already used')
      server = createCspServer(directory)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing typing server address')
      return `http://${address.address}:${address.port}`
    },
    cleanup() {
      if (closed) return
      closed = true
      server?.close()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

// The test adapter writes both Markdown and a JSON byte array. Together they exceed
// WebKit's storage quota for large notes. This fresh page needs no persistence on reload.
export function installTypingStorage() {
  const data = new Map([['devot.defaultMode', 'edit']])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return data.size
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, value: string) => void data.set(k, String(value)),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear(),
    },
  })
}

export function typingSteps(position: TypingPosition, keys: string) {
  const prefix = `Probe ${position.name} `
  return [...keys].map((key, i) => ({
    key,
    column: prefix.length + i,
    before: `${prefix}${keys.slice(0, i)}here.`,
    after: `${prefix}${keys.slice(0, i + 1)}here.`,
  }))
}

export function summarizeTyping(frames: { editor: number; preview: number }[], expected: number) {
  if (
    frames.length !== expected ||
    frames.some(
      ({ editor, preview }) =>
        !Number.isFinite(editor) || editor < 0 || !Number.isFinite(preview) || preview < 0,
    )
  )
    throw new Error('Missing typed text or incomplete frame timings')
  return {
    keys: frames.length,
    editorMs: summarize(frames.map(({ editor }) => editor)),
    previewMs: summarize(frames.map(({ preview }) => preview)),
  }
}

type Editor = { cmTile: { view: EditorView } }
type BenchWindow = typeof globalThis & { devotBench: BenchApi }

async function typeAt(page: Page, position: TypingPosition, letters: string) {
  const body = page.getByRole('textbox', { name: 'Note body' })
  const target = `article[aria-label=Preview] p[data-source-line="${position.line}"]`
  const steps = typingSteps(position, letters)
  await body.evaluate(
    (el, { line, column }) => {
      const view = (el as unknown as Editor).cmTile.view
      view.dispatch({
        selection: { anchor: view.state.doc.line(line).from + column },
        scrollIntoView: true,
      })
      view.focus()
      ;(globalThis as BenchWindow).devotBench.keys = []
    },
    { line: position.line, column: steps[0]!.column },
  )
  await page.locator(target).scrollIntoViewIfNeeded()
  for (const [index, edit] of steps.entries()) {
    await body.evaluate(
      (el, { line, selector, step }) => {
        const view = (el as unknown as Editor).cmTile.view
        const bench = (globalThis as BenchWindow).devotBench
        const at = view.state.doc.line(line)
        const anchor = at.from + step.column
        let paragraph = document.querySelector(selector)
        const shown = () => {
          if (!paragraph?.isConnected || !paragraph.matches(selector))
            paragraph = document.querySelector(selector)
          return paragraph?.textContent === step.after
        }
        if (
          at.text !== step.before ||
          !view.state.selection.main.empty ||
          view.state.selection.main.head !== anchor ||
          paragraph?.textContent !== step.before
        )
          throw new Error(`Wrong typing target on line ${line}`)
        window.addEventListener(
          'keydown',
          (event) => {
            const start = performance.now()
            const editorFrame = bench
              .painted()
              .then(() =>
                event.key === step.key &&
                view.state.doc.line(line).text === step.after &&
                view.state.selection.main.head === anchor + 1
                  ? performance.now() - start
                  : -1,
              )
            const previewFrame = bench.when(shown, start).then(async (ms) => {
              if (ms < 0) return -1
              await bench.painted()
              return shown() ? performance.now() - start : -1
            })
            void Promise.all([editorFrame, previewFrame]).then(([editor, preview]) =>
              bench.keys.push({ editor, preview }),
            )
          },
          { once: true, capture: true },
        )
      },
      { line: position.line, selector: target, step: edit },
    )
    await page.keyboard.press(edit.key)
    await page.waitForFunction((i) => (globalThis as BenchWindow).devotBench.keys.length > i, index)
    await page.waitForTimeout(120)
  }
  const frames = await page.evaluate(() => (globalThis as BenchWindow).devotBench.keys)
  return { ...position, ...summarizeTyping(frames, steps.length) }
}

export async function measureLargeTyping(page: Page, size: LargeTypingSize, keyCount: number) {
  const { source, positions } = largeTypingSample(size)
  const body = page.getByRole('textbox', { name: 'Note body' })
  await page.getByRole('button', { name: 'New Note', exact: true }).click()
  await body.click()
  await page.keyboard.insertText('x')
  await body.evaluate((el, text) => {
    const view = (el as unknown as Editor).cmTile.view
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  }, source)
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Split' })
    .click()
  await page
    .getByRole('article', { name: 'Preview' })
    .getByText('Probe end here.', { exact: true })
    .waitFor({ state: 'attached', timeout: 120_000 })
  const keys = 'abcdefghijklmnopqrstuvwxyzabcd'.slice(0, keyCount)
  const runs = []
  for (const position of positions) runs.push(await typeAt(page, position, keys))
  return { size, bytes: Buffer.byteLength(source), storage: 'page memory', positions: runs }
}
