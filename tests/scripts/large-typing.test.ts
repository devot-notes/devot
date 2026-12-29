import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { tempDir } from '../support/temp-dirs'
import { largeTypingSample } from '../../scripts/bench/fixtures.ts'
import {
  largeTypingOptions,
  installTypingStorage,
  typingBuild,
  typingSteps,
  summarizeTyping,
} from '../../scripts/bench/large-typing.ts'

it('leaves existing benchmark modes alone and isolates the large typing report', () => {
  expect(largeTypingOptions([])).toBeUndefined()
  expect(largeTypingOptions(['--quick', '--search-only'])).toBeUndefined()
  expect(largeTypingOptions(['--', '--quick', '--large-typing', '250KB'])).toEqual({
    size: '250KB',
    out: expect.stringMatching(/^out\/benchmarks\/split-250KB-\d+\.json$/),
  })
  const out = join(tempDir('devot-large-typing-'), 'scratch.json')
  expect(largeTypingOptions(['--large-typing', '1MB', '--out', out])).toEqual({
    size: '1MB',
    out,
  })
  expect(() => largeTypingOptions(['--large-typing'])).toThrow('Choose --large-typing')
  expect(() => largeTypingOptions(['--large-typing', '100KB'])).toThrow('Choose --large-typing')
  expect(() => largeTypingOptions(['--large-typing=5MB'])).toThrow('Choose --large-typing')
  expect(() => largeTypingOptions(['--large-typing', '5MB', '--search-only'])).toThrow('separately')
  expect(() => largeTypingOptions(['--large-typing', '1MB', '--large-typing', '5MB'])).toThrow(
    'Choose --large-typing',
  )
  expect(() => largeTypingOptions(['--large-typing', '250KB', '--out'])).toThrow('Supply a file')
  expect(() =>
    largeTypingOptions(['--large-typing', '250KB', '--out', 'docs/benchmarks/results.json']),
  ).toThrow('new file')
})

it('cleans only its own build and keeps a report in the former shared build folder', () => {
  const root = tempDir('devot-typing-build-')
  const oldBuild = join(root, 'dist-bench', 'large-typing')
  mkdirSync(oldBuild, { recursive: true })
  const existing = join(oldBuild, 'existing.txt')
  writeFileSync(existing, 'kept')
  const report = join(oldBuild, 'report.json')
  const options = largeTypingOptions(['--large-typing', '250KB', '--out', report])!
  const first = typingBuild(root)
  const second = typingBuild(root)
  expect(first.directory).not.toBe(second.directory)
  writeFileSync(join(first.directory, 'index.html'), 'first')
  writeFileSync(join(second.directory, 'index.html'), 'second')
  writeFileSync(options.out, '{}', { flag: 'wx' })
  first.cleanup()
  expect(existsSync(first.directory)).toBe(false)
  expect(readFileSync(join(second.directory, 'index.html'), 'utf8')).toBe('second')
  // The runner also invokes cleanup on exit. A reused path no longer belongs to it.
  mkdirSync(first.directory)
  first.cleanup()
  expect(existsSync(first.directory)).toBe(true)
  second.cleanup()
  expect(readFileSync(report, 'utf8')).toBe('{}')
  expect(readFileSync(existing, 'utf8')).toBe('kept')
})

it('serves the isolated UI on loopback with the production CSP and an assigned port', async () => {
  const build = typingBuild(tempDir('devot-typing-server-'))
  try {
    writeFileSync(join(build.directory, 'index.html'), '<p>Local probe</p>')
    const origin = await build.serve()
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/)
    const response = await fetch(origin)
    expect(response.headers.get('content-security-policy')).toContain(
      "script-src 'self' tauri://localhost",
    )
    expect(await response.text()).toBe('<p>Local probe</p>')
  } finally {
    build.cleanup()
  }
  expect(existsSync(build.directory)).toBe(false)
})

it('keeps the test adapter records in a fresh page without browser storage quotas', () => {
  vi.stubGlobal('localStorage', undefined)
  try {
    installTypingStorage()
    expect(localStorage.getItem('devot.defaultMode')).toBe('edit')
    const note = 'a'.repeat(6_000_000)
    localStorage.setItem('devot.test.notes', note)
    expect(localStorage.getItem('devot.test.notes')?.length).toBe(note.length)
    localStorage.removeItem('devot.test.notes')
    expect(localStorage.getItem('devot.test.notes')).toBeNull()
    localStorage.clear()
    expect(localStorage.length).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  ['250KB', 250_000],
  ['1MB', 1_000_000],
  ['5MB', 5_000_000],
] as const)('prepares distinct, stable edit positions for %s', (size, bytes) => {
  const { source, positions } = largeTypingSample(size)
  expect(Math.abs(Buffer.byteLength(source) - bytes)).toBeLessThan(bytes / 100)
  expect(source === largeTypingSample(size).source).toBe(true)
  for (const token of [
    '[^',
    ']: ',
    '\u7b14\u8bb0',
    '\u{1f4dd}',
    '```mermaid',
    '| Name |',
    '- [ ] ',
  ])
    expect(source.includes(token)).toBe(size !== '5MB')
  expect(positions.map((position) => position.name)).toEqual(['top', 'middle', 'end'])
  const lines = source.split('\n')
  for (const [index, position] of positions.entries()) {
    const steps = typingSteps(position, 'abc')
    const original = lines[position.line - 1]!
    expect(source.indexOf(original)).toBe(source.lastIndexOf(original))
    expect(source.indexOf(original) / source.length).toBeCloseTo(index / 2, 1)
    for (const { key, column, before, after } of steps) {
      const text = lines[position.line - 1]!
      expect(text).toBe(before)
      lines[position.line - 1] = text.slice(0, column) + key + text.slice(column)
      expect(lines[position.line - 1]).toBe(after)
    }
    expect(lines[position.line - 1]).toContain('abc')
  }
})

it('rejects incomplete or timed-out frames instead of reporting partial timings', () => {
  const frame = { editor: 10, preview: 18 }
  expect(summarizeTyping([frame], 1).previewMs.median).toBe(18)
  expect(() => summarizeTyping([frame], 2)).toThrow('incomplete frame timings')
  expect(() => summarizeTyping([{ ...frame, editor: -1 }], 1)).toThrow('incomplete frame timings')
  expect(() => summarizeTyping([{ ...frame, preview: Number.NaN }], 1)).toThrow(
    'incomplete frame timings',
  )
})
