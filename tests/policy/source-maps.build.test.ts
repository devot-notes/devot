import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildUi,
  sourceMapLeaks,
  spikeLeaks,
  SPIKES_MARKER,
  TEST_STORAGE_MARKER,
  testStorageLeaks,
} from '../../scripts/release/ui'
import { tempDir } from '../support/temp-dirs'

// Release UI builds never carry source maps, the UI tests' in-memory storage, or debug-only spike probes.

const root = join(import.meta.dirname, '../..')
const vite = JSON.stringify(createRequire(import.meta.url).resolve('vite'))
const work = tempDir('devot-release-')

function tree(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

function allFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
}

describe('release bundle leak checks', () => {
  it('find map files and comments that point to a map', () => {
    const dir = join(work, 'leaks')
    tree(dir, {
      'index.html': '<script src="a.js"></script>',
      'assets/a.js': 'console.log(1)\n//# sourceMappingURL=a.js.map\n',
      'assets/a.js.map': '{}',
      'assets/b.css': 'p{}\n/*# sourceMappingURL=b.css.map */\n',
      'assets/old.js': 'f()\n//@ sourceMappingURL=old.js.map',
      // Text that only mentions the comment is not one.
      'assets/clean.js': 'const s = "//# sourceMappingURL=x";\n',
      'assets/w/c.mjs.map': '{}',
    })
    expect(sourceMapLeaks(dir).sort()).toEqual([
      'assets/a.js',
      'assets/a.js.map',
      'assets/b.css',
      'assets/old.js',
      'assets/w/c.mjs.map',
    ])
  })

  it('find the UI test storage marker and the spike harness marker', () => {
    const dir = join(work, 'markers')
    tree(dir, {
      'assets/a.js': `console.log(${JSON.stringify(TEST_STORAGE_MARKER)})\n`,
      'assets/b.js': `console.log(${JSON.stringify(SPIKES_MARKER)})\n`,
      'assets/c.js': 'console.log("ok")\n',
    })
    expect(testStorageLeaks(dir)).toEqual(['assets/a.js'])
    expect(spikeLeaks(dir)).toEqual(['assets/b.js'])
  })

  it('builds a clean release UI bundle with no source maps, test storage, or spikes', async () => {
    const dir = join(work, 'clean-app')
    const outDir = join(dir, 'dist')
    tree(dir, {
      'index.html': '<script type="module" src="./main.js"></script>',
      'main.js': 'console.log("hello")\n',
      'vite.config.mjs': `import { defineConfig } from ${vite}\nexport default defineConfig({ root: ${JSON.stringify(dir)} })\n`,
    })
    await buildUi(dir, { outDir, configFile: join(dir, 'vite.config.mjs'), env: {} })
    expect(allFiles(outDir).some((f) => f.endsWith('.map'))).toBe(false)
    expect(sourceMapLeaks(outDir)).toEqual([])
    expect(testStorageLeaks(outDir)).toEqual([])
    expect(spikeLeaks(outDir)).toEqual([])
  })

  it('fails if the UI test storage leaks into a release build', async () => {
    const dir = join(work, 'storage-leak-app')
    const outDir = join(dir, 'dist')
    tree(dir, {
      'index.html': '<script type="module" src="./main.js"></script>',
      'main.js': `console.log(${JSON.stringify(TEST_STORAGE_MARKER)})\n`,
      'vite.config.mjs': `import { defineConfig } from ${vite}\nexport default defineConfig({ root: ${JSON.stringify(dir)} })\n`,
    })
    await expect(
      buildUi(dir, { outDir, configFile: join(dir, 'vite.config.mjs'), env: {} }),
    ).rejects.toThrow(/E_TEST_STORAGE_LEAK/)
  })

  it('fails if the spike harness leaks into a non-debug build, and allows it in a debug build', async () => {
    const dir = join(work, 'spike-leak-app')
    const outDir = join(dir, 'dist')
    tree(dir, {
      'index.html': '<script type="module" src="./main.js"></script>',
      'main.js': `console.log(${JSON.stringify(SPIKES_MARKER)})\n`,
      'vite.config.mjs': `import { defineConfig } from ${vite}\nexport default defineConfig({ root: ${JSON.stringify(dir)} })\n`,
    })
    await expect(
      buildUi(dir, { outDir, configFile: join(dir, 'vite.config.mjs'), env: {} }),
    ).rejects.toThrow(/E_SPIKES_LEAK/)
    await expect(
      buildUi(dir, {
        outDir,
        configFile: join(dir, 'vite.config.mjs'),
        env: { TAURI_ENV_DEBUG: 'true' },
      }),
    ).resolves.toBeUndefined()
  })

  it('keeps the real UI release config free of source maps, test storage and spikes', async () => {
    const outDir = join(work, 'real-dist')
    await buildUi(root, { outDir, env: {} })
    expect(sourceMapLeaks(outDir)).toEqual([])
    expect(testStorageLeaks(outDir)).toEqual([])
    expect(spikeLeaks(outDir)).toEqual([])
  }, 180_000)

  it('keeps the markers in memory.ts and spikes.ts so the leak checks catch them', () => {
    expect(readFileSync(join(root, 'src/renderer/src/storage/memory.ts'), 'utf8')).toContain(
      TEST_STORAGE_MARKER,
    )
    expect(readFileSync(join(root, 'src/renderer/src/phone/screens/spikes.ts'), 'utf8')).toContain(
      SPIKES_MARKER,
    )
  })
})
