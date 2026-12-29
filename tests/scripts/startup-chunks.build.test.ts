import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { build, type Plugin } from 'vite'
import { beforeAll, expect, it, vi } from 'vitest'
import { tempDir } from '../support/temp-dirs'
import { messages as browserExtensions } from '../../src/renderer/src/i18n/en/browserExtensions'
import { en } from '../../src/renderer/src/i18n/en'

// What a window parses before its first paint, and the worker before `init` answers (#742).
// The budgets hold the gain: raise one only with a reason in the pull request.
const MAIN_EAGER_BUDGET = 1_460_000
const WORKER_EAGER_BUDGET = 340_000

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
  return staticallyLoaded(chunks, entry!)
}

function staticallyLoaded(chunks: Map<string, Chunk>, rootFile: string): Chunk[] {
  const seen = new Set<string>()
  const queue = [rootFile]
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

it('opens the library before the first note editor and its writing surfaces are needed', () => {
  const editor =
    /\/src\/renderer\/src\/(?:NoteEditor\.tsx|editor\/(?:shadowFrame|write\/index)\.ts)$/
  const languages = /\/design\/icons\/languages\.json$/
  expect(modulesOf(eager(main, 'main'), editor)).toEqual([])
  expect(modulesOf(eager(main, 'main'), languages)).toEqual([])
  expect(modulesOf([...main.values()], editor)).toHaveLength(3)
  expect(modulesOf([...main.values()], languages)).toHaveLength(1)
})

it('can hold early keystrokes without loading the editor view or its keymaps', () => {
  const view =
    /\/@codemirror\/(?:view|state|commands|language)\/|\/src\/renderer\/src\/editor\/earlyKeys\.ts$/
  expect(modulesOf(eager(main, 'main'), view)).toEqual([])
  expect(modulesOf([...main.values()], view)).toHaveLength(5)
})

it('registers commands and note links without loading the editor toolbars or Markdown grammar', () => {
  const actions =
    /\/src\/renderer\/src\/(?:linkCompletion|editor\/(?:alertMenu|lineCommands|blocks|markdown|formats))\.ts$|\/@codemirror\/lang-markdown\//
  expect(modulesOf(eager(main, 'main'), actions)).toEqual([])
  expect(modulesOf([...main.values()], actions)).toHaveLength(7)
})

it('keeps background preview and language warm-up code out of the main window entry', () => {
  const warm =
    /\/src\/renderer\/src\/preview\/dom\.ts$|\/@codemirror\/language-data\/|\/property-information\//
  expect(modulesOf(eager(main, 'main'), warm)).toEqual([])
  expect(modulesOf([...main.values()], warm)).toHaveLength(3)
})

it('validates note metadata without loading the document engine into the main window', () => {
  const engine = /\/node_modules\/yjs\//
  expect(modulesOf(eager(main, 'main'), engine)).toEqual([])
  expect(modulesOf([...main.values()], engine)).toEqual(['yjs'])
  expect(modulesOf(eager(worker, 'core.worker'), engine)).toEqual(['yjs'])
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

it('ships notebook search terms only in the picker, never in a startup or worker chunk', () => {
  const catalogs = /\/design\/icons\/notebook-(?:lucide|symbols|kubai)\.json$/
  expect(modulesOf(eager(main, 'main'), catalogs)).toEqual([])
  expect(modulesOf([...worker.values()], catalogs)).toEqual([])
  expect(modulesOf([...main.values()], catalogs)).toHaveLength(3)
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

it('keeps full Markdown rendering and HTML parsing outside the core worker startup', () => {
  const renderers = /\/src\/core\/preview\/(?:index|builtins|live)\.ts$/
  const htmlParser = /\/node_modules\/parse5\//
  const chunks = eager(worker, 'core.worker')
  expect(modulesOf(chunks, renderers)).toEqual([])
  expect(modulesOf(chunks, htmlParser)).toEqual([])
  // An enabled mirror or sync engine can start immediately after init.
  for (const module of ['/src/core/sync/engine.ts', '/src/core/mirror.ts']) {
    const file = [...worker].find(([, chunk]) =>
      chunk.modules.some((id) => id.endsWith(module)),
    )?.[0]
    expect(file).toBeDefined()
    expect(modulesOf(staticallyLoaded(worker, file!), renderers)).toEqual([])
  }
  expect(modulesOf([...worker.values()], renderers)).toHaveLength(3)
  expect(modulesOf([...worker.values()], htmlParser)).toEqual(['parse5'])
})

it('loads template handling and YAML only for a template, preview or note with front matter', () => {
  const yaml = /\/node_modules\/yaml\//
  const services = /\/src\/core\/(?:templates|dailyNotes|frontMatter|noteFacts)\.ts$/
  const chunks = eager(worker, 'core.worker')
  expect(modulesOf(chunks, services)).toEqual([])
  expect(modulesOf(chunks, yaml)).toEqual([])
  expect(modulesOf([...worker.values()], services)).toHaveLength(4)
  expect(modulesOf([...worker.values()], yaml)).toEqual(['yaml'])
})

it('loads graph selection and layout only on the first graph request', () => {
  const graph = /\/src\/(?:core\/(?:graph|notes\/graphRead)|renderer\/src\/graph\/graphWire)\.ts$/
  expect(modulesOf(eager(worker, 'core.worker'), graph)).toEqual([])
  expect(modulesOf([...worker.values()], graph)).toHaveLength(3)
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
