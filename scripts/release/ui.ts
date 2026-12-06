import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

/** Marker kept in src/renderer/src/storage/memory.ts so a release build fails if it leaks in. */
export const TEST_STORAGE_MARKER = 'devot.test.notes'

/** Marker kept in src/renderer/src/phone/screens/spikes.ts so a release build fails if it leaks in. */
export const SPIKES_MARKER = '__devotSpikes'

const MAP_COMMENT = /(?:^|\n)[ \t]*\/[/*][#@][ \t]*sourceMappingURL=/

export function appVersion(root: string): string {
  const toml = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8')
  const version = /^\s*version\s*=\s*"([^"]+)"/m.exec(toml)?.[1]
  if (!version) throw new Error('E_RELEASE_APP_VERSION: no version in src-tauri/Cargo.toml')
  return version
}

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

function rel(dir: string, file: string): string {
  return relative(dir, file).replaceAll('\\', '/')
}

/** Files in `dir` that are source maps or contain a sourceMappingURL comment. */
export function sourceMapLeaks(dir: string): string[] {
  const leaks: string[] = []
  for (const file of filesIn(dir)) {
    if (file.endsWith('.map')) {
      leaks.push(rel(dir, file))
      continue
    }
    if (/\.(?:[cm]?js|css)$/.test(file) && MAP_COMMENT.test(readFileSync(file, 'utf8'))) {
      leaks.push(rel(dir, file))
    }
  }
  return leaks
}

function markerLeaks(dir: string, marker: string): string[] {
  return filesIn(dir)
    .filter(
      (file) => /\.(?:[cm]?js|html)$/.test(file) && readFileSync(file, 'utf8').includes(marker),
    )
    .map((file) => rel(dir, file))
}

/** Files in `dir` that carry the UI tests' in-memory storage. */
export function testStorageLeaks(dir: string): string[] {
  return markerLeaks(dir, TEST_STORAGE_MARKER)
}

/** Files in `dir` that carry the debug-only native-screen spike harness. */
export function spikeLeaks(dir: string): string[] {
  return markerLeaks(dir, SPIKES_MARKER)
}

export async function buildUi(
  root = process.cwd(),
  options: { outDir?: string; configFile?: string; env?: NodeJS.ProcessEnv } = {},
) {
  const env = options.env ?? process.env
  const outDir = options.outDir ?? join(root, 'dist')
  const configFile = options.configFile ?? join(root, 'vite.config.ts')
  await build({
    configFile,
    build: { outDir, emptyOutDir: true, sourcemap: false },
  })
  const mapLeaks = sourceMapLeaks(outDir)
  if (mapLeaks.length > 0) {
    throw new Error(`E_SOURCE_MAP_LEAK: ${mapLeaks.join(', ')}`)
  }
  const storageLeaks = testStorageLeaks(outDir)
  if (storageLeaks.length > 0) {
    throw new Error(`E_TEST_STORAGE_LEAK: ${storageLeaks.join(', ')}`)
  }
  if (env['TAURI_ENV_DEBUG'] !== 'true') {
    const spikes = spikeLeaks(outDir)
    if (spikes.length > 0) {
      throw new Error(`E_SPIKES_LEAK: ${spikes.join(', ')}`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildUi()
}
