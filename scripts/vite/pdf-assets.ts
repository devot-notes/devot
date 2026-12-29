import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

export function pdfAssets(): Plugin {
  const require = createRequire(import.meta.url)
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const assets = new Set([
    'LICENSE',
    'wasm/jbig2_nowasm_fallback.js',
    'wasm/openjpeg_nowasm_fallback.js',
    'wasm/LICENSE_JBIG2',
    'wasm/LICENSE_OPENJPEG',
    'wasm/LICENSE_PDFJS_JBIG2',
    'wasm/LICENSE_PDFJS_OPENJPEG',
    'cmaps/LICENSE',
    ...readdirSync(join(root, 'cmaps'))
      .filter((name) => name.endsWith('.bcmap'))
      .map((name) => `cmaps/${name}`),
  ])
  // The worker imports the decoders by their original filenames.
  return {
    name: 'pdf-assets',
    configureServer(server) {
      const prefix = `${server.config.base}pdfjs/`
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?', 1)[0]
        const asset = path?.startsWith(prefix) ? path.slice(prefix.length) : ''
        if (!assets.has(asset)) return next()
        response.setHeader(
          'Content-Type',
          asset.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
        )
        response.end(readFileSync(join(root, asset)))
      })
    },
    generateBundle() {
      for (const asset of assets) {
        this.emitFile({
          type: 'asset',
          fileName: `pdfjs/${asset}`,
          source: readFileSync(join(root, asset)),
        })
      }
    },
  }
}
