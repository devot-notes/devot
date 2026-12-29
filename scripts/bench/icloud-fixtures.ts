// Offline sources for the bulk sync device plan (#607). Without --out this only prints sizes.
// node scripts/bench/icloud-fixtures.ts --notes 100000 [--images 300] [--out new-folder]
import { mkdirSync, realpathSync, statfsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { crc32, deflateSync } from 'node:zlib'

// File > Import counts Markdown across the entire pick (src-tauri/src/import.rs).
const BATCH = 10_000
const IMAGE_BYTES = 10 * 1024 * 1024
const USAGE = 'E_SYNC_FIXTURE_ARGS'

function options() {
  const { values, tokens } = parseArgs({
    options: { notes: { type: 'string' }, images: { type: 'string' }, out: { type: 'string' } },
    tokens: true,
  })
  const { notes, images = '0', out } = values
  if (
    tokens.length !== Object.keys(values).length ||
    !notes ||
    !/^[1-9]\d*$/.test(notes) ||
    Number(notes) > 100_000 ||
    !/^(0|[1-9]\d*)$/.test(images) ||
    Number(images) > Number(notes) ||
    (out !== undefined && !out.trim())
  )
    throw new Error(USAGE)
  return { notes: Number(notes), images: Number(images), out }
}

// Each thousand notes exercises every decimal order of magnitude from 1 KB to 1 MB.
function size(id: number) {
  if (id % 1000 === 0) return 1_000_000
  if (id % 100 === 0) return 100_000
  return id % 10 === 0 ? 10_000 : 1000
}

function markdown(name: string, bytes: number, image: boolean) {
  const heading =
    '# Sync fixture ' + name + '\n\n' + (image ? '![Grid ' + name + '](' + name + '.png)\n\n' : '')
  const line = 'Generated text for the offline sync test ' + name + '.\n'
  const remaining = bytes - heading.length - 1
  return heading + line.repeat(Math.ceil(remaining / line.length)).slice(0, remaining) + '\n'
}

function chunk(kind: string, data: Buffer) {
  const block = Buffer.alloc(data.length + 12)
  block.writeUInt32BE(data.length)
  block.write(kind, 4, 'ascii')
  data.copy(block, 8)
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4)
  return block
}

// Produce a distinct decodable RGB image for every link. Uncompressed scanlines
// account for almost all of the size. A private PNG ancillary chunk fills the remainder.
function imageFor(id: number) {
  const width = 2048
  const height = 1700
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const pixels = Buffer.alloc((1 + 3 * width) * height)
  let at = 0
  for (let y = 0; y < height; y++) {
    at++
    for (let x = 0; x < width; x++) {
      pixels[at++] = x + id
      pixels[at++] = y + (id >>> 8)
      pixels[at++] = (x ^ y) + (id >>> 16)
    }
  }
  const start = Buffer.from('89504e470d0a1a0a', 'hex')
  const info = chunk('IHDR', header)
  const data = chunk('IDAT', deflateSync(pixels, { level: 0 }))
  const end = chunk('IEND', Buffer.alloc(0))
  const spare = IMAGE_BYTES - start.length - info.length - data.length - end.length - 12
  return Buffer.concat([start, info, data, chunk('paDd', Buffer.alloc(spare)), end])
}

function main() {
  const { notes, images, out } = options()
  const batches = Array.from({ length: Math.ceil(notes / BATCH) }, (_, i) =>
    Math.min(BATCH, notes - i * BATCH),
  )
  const disk = out ? statfsSync(dirname(out)) : undefined
  const block = disk?.bsize || 1
  const rounded = (bytes: number) => Math.ceil(bytes / block) * block
  let required = images * rounded(IMAGE_BYTES)
  let noteBytes = 0
  for (let id = 1; id <= notes; id++) {
    noteBytes += size(id)
    required += rounded(size(id))
  }
  const summary = {
    written: out !== undefined,
    notes,
    images,
    noteBytes,
    imageBytes: images * IMAGE_BYTES,
    batches,
  }
  if (out && disk) {
    if (required > disk.bavail * block) throw new Error('E_SYNC_FIXTURE_SPACE')
    mkdirSync(out, { mode: 0o700 })
    // join() would collapse link/.. before the filesystem follows the link.
    const created = realpathSync.native(out)
    let id = 0
    for (const [index, count] of batches.entries()) {
      const folder = join(created, 'batch-' + String(index + 1).padStart(2, '0'))
      mkdirSync(folder)
      for (let n = 0; n < count; n++) {
        id++
        const name = String(id).padStart(6, '0')
        if (id <= images) writeFileSync(join(folder, name + '.png'), imageFor(id), { flag: 'wx' })
        writeFileSync(join(folder, name + '.md'), markdown(name, size(id), id <= images), {
          flag: 'wx',
        })
      }
    }
    // Only a complete run has a manifest. Keep it outside the folders the owner imports.
    writeFileSync(join(created, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n', {
      flag: 'wx',
    })
  }
  console.log(JSON.stringify(summary))
}

try {
  main()
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code
  const message = error instanceof Error ? error.message : ''
  if (message === USAGE || code?.startsWith('ERR_PARSE_ARGS')) console.error(USAGE)
  else if (code === 'EEXIST') console.error('E_SYNC_FIXTURE_EXISTS')
  else if (code === 'ENOSPC' || message === 'E_SYNC_FIXTURE_SPACE')
    console.error('E_SYNC_FIXTURE_SPACE')
  else console.error('E_SYNC_FIXTURE_WRITE')
  process.exitCode = 1
}
