import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { crc32, inflateSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { importMarkdown } from '../../src/core'
import { fileLinks, MAX_FILE_BYTES } from '../../src/core/files'
import { coreServices } from '../support/core-services'
import { tempSqliteAdapter } from '../support/sqlite-adapter'
import { tempDir } from '../support/temp-dirs'

const script = 'scripts/bench/icloud-fixtures.ts'

function cli(...args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
}

it('plans the 100,000-note run without writing and respects the native per-pick limit', () => {
  const result = cli('--notes', '100000', '--images', '300')
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    written: false,
    notes: 100000,
    images: 300,
    noteBytes: 370000000,
    imageBytes: 300 * MAX_FILE_BYTES,
    batches: Array(10).fill(10000),
  })
  expect(readFileSync('src-tauri/src/import.rs', 'utf8')).toContain(
    'const MAX_FILES: usize = 10_000;',
  )
  expect(JSON.parse(cli('--notes', '10001').stdout).batches).toEqual([10000, 1])
})

it.each([
  ['--images', '1'],
  ['--notes', '0'],
  ['--notes', '-1'],
  ['--notes', '2.5'],
  ['--notes', '100001'],
  ['--notes', '2', '--images', '3'],
  ['--notes', '10', '--images', '-1'],
  ['--notes', '10', '--notes', '20'],
  ['--notes', '1', '--imagse', '1'],
])('refuses an invalid plan before creating its folder %o', (...args) => {
  const out = join(tempDir('devot-fixture-'), 'new')
  const result = cli(...args, '--out', out)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('E_SYNC_FIXTURE_ARGS')
  expect(existsSync(out)).toBe(false)
})

it('never mixes with an existing directory or replaces its contents', () => {
  const out = tempDir('devot-existing-')
  writeFileSync(join(out, 'original.md'), 'untouched')
  const result = cli('--notes', '1', '--out', out)
  expect(result.status).toBe(1)
  expect(result.stderr.trim()).toBe('E_SYNC_FIXTURE_EXISTS')
  expect(readdirSync(out)).toEqual(['original.md'])
  expect(readFileSync(join(out, 'original.md'), 'utf8')).toBe('untouched')
})

it('keeps every batch and the manifest in the directory it created through a link', () => {
  const root = tempDir('devot-fixture-path-')
  const target = join(root, 'destination', 'nested')
  mkdirSync(target, { recursive: true })
  const link = join(root, 'link')
  symlinkSync(target, link, 'dir')
  const existing = join(root, 'generated')
  mkdirSync(existing)
  writeFileSync(join(existing, 'original.md'), 'untouched')

  // Preserve the spelling the caller supplies. Joining here would skip the link.
  const result = cli('--notes', '1', '--out', link + '/../generated')
  expect(result.status).toBe(0)
  expect(readdirSync(existing)).toEqual(['original.md'])
  const out = join(root, 'destination', 'generated')
  expect(readdirSync(out).sort()).toEqual(['batch-01', 'manifest.json'])
  expect(statSync(join(out, 'batch-01', '000001.md')).size).toBe(1000)
  expect(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))).toEqual(
    JSON.parse(result.stdout),
  )
})

it('generates deterministic Markdown of the advertised sizes, including the upper bound', () => {
  const root = tempDir('devot-notes-')
  const out = join(root, 'generated')
  const result = cli('--notes', '1000', '--out', out)
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toMatchObject({ written: true, noteBytes: 3700000, images: 0 })
  expect(readdirSync(out).sort()).toEqual(['batch-01', 'manifest.json'])
  expect(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))).toEqual(
    JSON.parse(result.stdout),
  )
  const folder = join(out, 'batch-01')
  const names = readdirSync(folder).sort()
  expect(names).toHaveLength(1000)
  for (const [index, size] of [
    [1, 1000],
    [10, 10000],
    [100, 100000],
    [1000, 1000000],
  ] as const) {
    expect(statSync(join(folder, names[index - 1]!)).size).toBe(size)
  }
  expect(cli('--notes', '1', '--out', join(root, 'another')).status).toBe(0)
  const read = (set: string) => readFileSync(join(root, set, 'batch-01', names[0]!), 'utf8')
  expect(read('generated')).toBe(read('another'))
})

it('imports the generated notes and exact 10 MiB PNG through the real Markdown service', async () => {
  const out = join(tempDir('devot-linked-'), 'generated')
  expect(cli('--notes', '2', '--images', '1', '--out', out).status).toBe(0)
  const folder = join(out, 'batch-01')
  const items = readdirSync(folder)
    .sort()
    .map((path) => ({ path, bytes: statSync(join(folder, path)).size }))
  const files = items.filter((f) => f.path.endsWith('.md'))
  const images = items.filter((f) => f.path.endsWith('.png'))
  expect(files.map((f) => f.bytes)).toEqual([1000, 1000])
  expect(images.map((f) => f.bytes)).toEqual([MAX_FILE_BYTES])
  const png = readFileSync(join(folder, images[0]!.path))
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const chunks: string[] = []
  const data: Buffer[] = []
  for (let offset = 8; offset < png.length;) {
    const end = offset + 8 + png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    chunks.push(type)
    expect(crc32(png.subarray(offset + 4, end))).toBe(png.readUInt32BE(end))
    if (type === 'IDAT') data.push(png.subarray(offset + 8, end))
    offset = end + 4
  }
  expect(chunks[0]).toBe('IHDR')
  expect(chunks).toContain('IDAT')
  expect(chunks.at(-1)).toBe('IEND')
  const pixels = inflateSync(Buffer.concat(data))
  expect(pixels.length).toBe((1 + 3 * png.readUInt32BE(16)) * png.readUInt32BE(20))
  const storage = tempSqliteAdapter('devot-fixtures-')
  const { notes, books, tags, newId } = coreServices(storage)
  const report = await importMarkdown({
    notes,
    books,
    tags,
    newId,
    scan: { id: 1, kind: 'folder', name: 'Generated', files, images, skipped: [] },
    source: {
      async read(path) {
        return readFileSync(join(folder, path), 'utf8')
      },
      async attach(path, file) {
        await storage.putFile({ ...file, name: path }, readFileSync(join(folder, path)))
      },
    },
  })
  expect(report).toMatchObject({ notes: 2, attachments: 1, problems: [] })
  const id = report.noteIds[files[0]!.path]!
  const note = await storage.getNote(id)
  const links = fileLinks(note!.bodyMd)
  expect(links).toHaveLength(1)
  const saved = await storage.syncFileData(links[0]!)
  expect(saved && png.equals(saved)).toBe(true)
  expect((await storage.listNotes()).map((n) => n.title).sort()).toEqual([
    'Sync fixture 000001',
    'Sync fixture 000002',
  ])
})
