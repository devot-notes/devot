import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { build, type Plugin } from 'vite'
import { beforeAll, expect, it, vi } from 'vitest'
import { tempDir } from '../support/temp-dirs'
import { messages as browserExtensions } from '../../src/renderer/src/i18n/en/browserExtensions'
import { en } from '../../src/renderer/src/i18n/en'

// What a window parses before its first paint, and the worker before `init` answers (#742).
// The budgets hold the gain: raise one only with a reason in the pull request.
const MAIN_EAGER_BUDGET = 2_412_000
const WORKER_EAGER_BUDGET = 969_200

// The window never parses or converts Markdown itself: the core worker does.
const MARKDOWN_STACK =
  /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(?:unified|remark-[^/]+|micromark[^/]*|mdast-util-[^/]+|hast-util-from-html|hast-util-to-mdast|parse5|yaml)\/|\/src\/core\/(?:import|htmlImport|templates|frontMatter)\.ts$/
const SERVER_RENDERING =
  /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?react-dom\/(?:server|cjs\/react-dom-server)/
const BROWSER_ONLY = /\/src\/renderer\/src\/i18n\/(?:en|zh-Hans)\/clipper\.ts$/
const EXTENSION_SETTINGS =
  /\/src\/renderer\/src\/(?:settings\/(?:HttpApiSection\.tsx|httpApi\.ts)|i18n\/(?:en|zh-Hans)\/browserExtensions\.ts)$/
const PLUGIN_SETTINGS = /\/src\/renderer\/src\/i18n\/en\/pluginSettings\.ts$/
const VIM = /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?@replit\/codemirror-vim\//
const WORKER_LAZY =
  /\/src\/(?:core\/(?:sync\/engine|mirror|import|htmlImport|export|htmlExport|ai|preview\/card|plugins\/(?:import|protocol))|renderer\/src\/importWorker)\.ts$/
const IMPORT_UI = /\/src\/(?:core\/import(?:Tree|Layout)\.ts|renderer\/src\/ImportDialog\.tsx)$/
const NOTEBOOK_ICON_PICKER =
  /\/(?:design\/icons\/notebook-kubai\.json|src\/renderer\/src\/NotebookIconDialog\.tsx)$/

interface Chunk {
  name: string
  code: string
  bytes: number
  isEntry: boolean
  imports: string[]
  modules: string[]
}

const root = join(import.meta.dirname, '../..')
const main = new Map<string, Chunk>()
const worker = new Map<string, Chunk>()
const outDir = tempDir('devot-startup-build-')

function record(into: Map<string, Chunk>): Plugin {
  return {
    name: 'record-chunks',
    generateBundle(_, bundle) {
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue
        into.set(file, {
          name: chunk.name,
          code: chunk.code,
          bytes: Buffer.byteLength(chunk.code),
          isEntry: chunk.isEntry,
          imports: chunk.imports,
          modules: Object.keys(chunk.modules),
        })
      }
    },
  }
}

/** The entry and every chunk it imports statically: what loads before the entry runs. */
function eager(chunks: Map<string, Chunk>, name: string): Chunk[] {
  const entry = [...chunks].find(([, chunk]) => chunk.isEntry && chunk.name === name)?.[0]
  expect(entry).toBeDefined()
  const seen = new Set<string>()
  const queue = [entry!]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file) || !chunks.has(file)) continue
    seen.add(file)
    queue.push(...chunks.get(file)!.imports)
  }
  return [...seen].map((file) => chunks.get(file)!)
}

const bytesOf = (chunks: Chunk[]) => chunks.reduce((sum, chunk) => sum + chunk.bytes, 0)
/** The packages, or the repository's own files, of the modules `pattern` matches. */
const modulesOf = (chunks: Chunk[], pattern: RegExp) => [
  ...new Set(
    chunks.flatMap((chunk) =>
      chunk.modules
        .filter((id) => pattern.test(id))
        .map(
          (id) =>
            /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ?? id.slice(root.length + 1),
        ),
    ),
  ),
]

beforeAll(async () => {
  // Vitest runs with NODE_ENV=test, which would build React's development bundle.
  vi.stubEnv('NODE_ENV', 'production')
  await build({
    configFile: join(root, 'vite.config.ts'),
    cacheDir: tempDir('devot-vite-cache-'),
    logLevel: 'silent',
    plugins: [record(main)],
    worker: { plugins: () => [record(worker)] },
    build: { outDir, emptyOutDir: true },
  })
  vi.unstubAllEnvs()
}, 180_000)

it('ships the PDF JavaScript decoders and packed CMaps without loading them at startup', () => {
  for (const asset of [
    'wasm/jbig2_nowasm_fallback.js',
    'wasm/openjpeg_nowasm_fallback.js',
    'cmaps/Adobe-Japan1-UCS2.bcmap',
  ]) {
    expect(readFileSync(join(outDir, 'pdfjs', asset))).toEqual(
      readFileSync(join(root, 'node_modules/pdfjs-dist', asset)),
    )
  }
  expect(eager(main, 'main').some((chunk) => chunk.code.includes('pdfjs/wasm/'))).toBe(false)
})

it('the main window loads no Markdown parsing or server rendering before its first paint', () => {
  const chunks = eager(main, 'main')
  expect(modulesOf(chunks, MARKDOWN_STACK)).toEqual([])
  expect(modulesOf(chunks, SERVER_RENDERING)).toEqual([])
  expect(modulesOf(chunks, BROWSER_ONLY)).toEqual([])
  expect(modulesOf(chunks, EXTENSION_SETTINGS)).toEqual([])
  expect(modulesOf(chunks, PLUGIN_SETTINGS)).toEqual([])
  expect(chunks.some((chunk) => chunk.code.includes(en['plugins.themesHint']))).toBe(false)
  expect(
    chunks.some((chunk) => chunk.code.includes(browserExtensions['browserExtensions.hint'])),
  ).toBe(false)
  const examples = /\/src\/renderer\/src\/(?:SearchExamples\.tsx|i18n\/en\/searchExamples\.ts)$/
  expect(modulesOf(chunks, examples)).toEqual([])
  expect(modulesOf([...main.values()], examples)).toHaveLength(2)
  expect(modulesOf(chunks, IMPORT_UI)).toEqual([])
  expect(modulesOf([...main.values()], IMPORT_UI).length).toBeGreaterThan(0)
  expect(modulesOf(chunks, /\/src\/renderer\/src\/TemplatePicker\.tsx$/)).toEqual([])
  expect(modulesOf(chunks, VIM)).toEqual([])
  expect(modulesOf([...main.values()], VIM)).toEqual(['@replit/codemirror-vim'])
  expect(bytesOf(chunks)).toBeLessThan(MAIN_EAGER_BUDGET)
})

it('loads the saved search dialog only when saving or editing a search', () => {
  const dialog = /\/src\/renderer\/src\/SavedSearchDialog\.tsx$/
  expect(modulesOf(eager(main, 'main'), dialog)).toEqual([])
  expect(modulesOf([...main.values()], dialog)).toHaveLength(1)
})

it('loads the Kubai picker catalog only when the notebook icon dialog opens', () => {
  expect(modulesOf(eager(main, 'main'), NOTEBOOK_ICON_PICKER)).toEqual([])
  expect(modulesOf([...main.values()], NOTEBOOK_ICON_PICKER)).toHaveLength(2)
})

it('the Settings window loads extension-registration controls and their messages', () => {
  const chunks = eager(main, 'settings')
  expect(modulesOf(chunks, EXTENSION_SETTINGS)).toHaveLength(3)
  expect(modulesOf(chunks, PLUGIN_SETTINGS)).toHaveLength(1)
  expect(chunks.some((chunk) => chunk.code.includes(en['plugins.themesHint']))).toBe(true)
  expect(
    chunks.some((chunk) => chunk.code.includes(browserExtensions['browserExtensions.hint'])),
  ).toBe(true)
})

it('the core worker loads sync, the mirror, import, export, AI and gallery cards only when they are used', () => {
  const chunks = eager(worker, 'core.worker')
  expect(modulesOf(chunks, /\/renderer\/src\/starterTemplates\.ts$/)).toEqual([])
  expect(modulesOf(chunks, WORKER_LAZY)).toEqual([])
  expect(modulesOf(chunks, BROWSER_ONLY)).toEqual([])
  expect(bytesOf(chunks)).toBeLessThan(WORKER_EAGER_BUDGET)
  // The lazy parts are still built, so the check above has something to check.
  expect(modulesOf([...worker.values()], WORKER_LAZY).length).toBeGreaterThan(0)
})

it('keeps task browsing and agent history and review outside the initial window load', () => {
  const tools = /\/src\/renderer\/src\/(?:TasksDialog|AgentHistoryDialog|AgentReviewDialog)\.tsx$/
  expect(modulesOf(eager(main, 'main'), tools)).toEqual([])
  expect(modulesOf([...main.values()], tools)).toHaveLength(3)
})
