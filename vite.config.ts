import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defaultClientConditions, defineConfig } from 'vite'
import { mermaidFrame } from './scripts/vite/mermaid-frame.ts'
import { pdfAssets } from './scripts/vite/pdf-assets.ts'

/** Whether a chain of static imports leads from a matching entry to `id`, which is not an entry. */
function loadsWithEntry(
  id: string,
  getModuleInfo: (id: string) => { isEntry: boolean; importers: string[] } | null,
  entryMatches: (entryId: string) => boolean = () => true,
): boolean {
  if (getModuleInfo(id)?.isEntry) return false
  const seen = new Set([id])
  const queue = [id]
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const info = getModuleInfo(next)
    if (info?.isEntry && entryMatches(next)) return true
    for (const importer of info?.importers ?? []) {
      if (!seen.has(importer)) {
        seen.add(importer)
        queue.push(importer)
      }
    }
  }
  return false
}

const isMainHtml = (id: string) =>
  id.endsWith('/src/renderer/index.html') || id.endsWith('/src/renderer/src/main.tsx')
const isExportHtml = (id: string) =>
  id.endsWith('/src/renderer/export.html') || id.endsWith('/src/renderer/src/export.ts')
const isOtherHtml = (id: string) =>
  !isMainHtml(id) &&
  (id.endsWith('.html') ||
    id.endsWith('/src/renderer/src/settings.tsx') ||
    id.endsWith('/src/renderer/src/quickCapture.tsx') ||
    id.endsWith('/src/renderer/src/note.tsx') ||
    id.endsWith('/src/renderer/src/export.ts'))
const isExcludedFromAppStartup = (id: string) =>
  isMainHtml(id) ||
  isOtherHtml(id) ||
  id.includes('/src/renderer/src/i18n/') ||
  id.includes('/src/renderer/src/settings/') ||
  id.includes('/lucide-react/dist/esm/icons/')

// The UI is served to Tauri's webview (see src-tauri/tauri.conf.json).
export default defineConfig({
  root: 'src/renderer',
  plugins: [react(), mermaidFrame(), pdfAssets()],
  clearScreen: false,
  // A phone reaches this Mac by its network address, which `tauri ios dev` passes here.
  server: { host: process.env.TAURI_DEV_HOST || false, port: 5173, strictPort: true },
  envDir: fileURLToPath(new URL('.', import.meta.url)),
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  // True only in the UI tests' build (vite.ui-test.config.ts): in-memory storage, no Tauri.
  // A define, not an env variable, so no .env file can turn it on; the release build fails
  // if the storage is in dist/ (scripts/release/ui.ts).
  // DEVOT_SPIKES (build.d.ts) follows Tauri's debug flag, and a release build fails if the probes are in dist/.
  define: {
    DEVOT_UI_TEST: 'false',
    DEVOT_SPIKES: JSON.stringify(process.env['TAURI_ENV_DEBUG'] === 'true'),
  },
  // The CSS minifier would write `rgb(… / 0.7)` as #rrggbbaa, rounding alpha to 1/255 steps, so
  // painted colours would drift from the tokens (tests/scripts/css-minify.test.ts). 16384 is
  // lightningcss's Features.HexAlphaColors; lightningcss comes with Vite, not as our dependency.
  css: { lightningcss: { include: 16384 } },
  // Markdown parsing runs in a Web Worker, where the DOM builds of some
  // packages (they decode entities through `document`) fail.
  resolve: { conditions: ['worker', ...defaultClientConditions] },
  // Vite's dependency scan does not follow `new Worker(new URL(...))`, so a package only the
  // core worker imports was found at first load; Vite re-bundled and reloaded every page and a
  // cold start lost the first tests. Naming the worker pre-bundles it
  // (tests/scripts/vite-deps.build.test.ts); entries replace the default pages, so they stay listed.
  optimizeDeps: { entries: ['*.html', 'src/core.worker.ts'] },
  // ES module workers, so lazy imports (math, emoji, highlighting, sync, import) become chunks.
  // No chunk may import the entry: WebKit runs the worker script a second time when one does,
  // and that copy answers with E_CORE_NOT_READY (tests/scripts/worker-chunks.build.test.ts).
  // So the entry is a facade, everything it loads statically goes to `core-shared`, and what
  // only lazy chunks share to `core-lazy`.
  worker: {
    format: 'es',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: 'core-shared',
              name: (id, ctx) =>
                loadsWithEntry(id, (other) => ctx.getModuleInfo(other)) ? 'core-shared' : null,
              priority: 2,
            },
            { name: 'core-lazy', minShareCount: 2, priority: 1 },
          ],
        },
      },
    },
  },
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    target: 'es2023',
    // Never ship source maps in the embedded dist/ bundle (checked by scripts/release/ui.ts).
    sourcemap: false,
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('src/renderer/index.html', import.meta.url)),
        settings: fileURLToPath(new URL('src/renderer/settings.html', import.meta.url)),
        quickCapture: fileURLToPath(new URL('src/renderer/quick-capture.html', import.meta.url)),
        note: fileURLToPath(new URL('src/renderer/note.html', import.meta.url)),
        mermaid: fileURLToPath(new URL('src/renderer/mermaid.html', import.meta.url)),
        export: fileURLToPath(new URL('src/renderer/export.html', import.meta.url)),
      },
      // Multi-page inputs otherwise split every small shared helper into its own startup chunk
      // (100+ modulepreload requests). Coalesce main's static startup graph into a few chunks
      // without pulling lazy or other-entry-only modules into main.
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^/]+[\\/]node_modules[\\/])?(?:react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              debugName: 'vendor-editor',
              name: (id, ctx) =>
                loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isMainHtml) &&
                !loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isExportHtml) &&
                /[\\/]node_modules[\\/](?:\.pnpm[\\/][^/]+[\\/]node_modules[\\/])?(?:@codemirror|@lezer|yjs|y-codemirror\.next|lib0|crelt|style-mod|w3c-keyname)[\\/]/.test(
                  id,
                )
                  ? 'vendor-editor'
                  : null,
              priority: 25,
            },
            {
              name: 'i18n-settings',
              test: /[\\/]src[\\/]renderer[\\/]src[\\/]i18n[\\/]en[\\/](?:browserExtensions|pluginSettings)\.ts$/,
              priority: 20,
            },
            {
              name: 'i18n-search-examples',
              test: /[\\/]src[\\/]renderer[\\/]src[\\/]i18n[\\/]en[\\/]searchExamples\.ts$/,
              priority: 20,
            },
            {
              debugName: 'app-shared',
              name: (id, ctx) =>
                !isExcludedFromAppStartup(id) &&
                loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isMainHtml) &&
                loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isOtherHtml) &&
                !loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isExportHtml)
                  ? 'app-shared'
                  : null,
              priority: 15,
            },
            {
              debugName: 'app-startup',
              name: (id, ctx) =>
                !isExcludedFromAppStartup(id) &&
                loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isMainHtml) &&
                !loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isOtherHtml) &&
                !loadsWithEntry(id, (other) => ctx.getModuleInfo(other), isExportHtml)
                  ? 'app-startup'
                  : null,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})
