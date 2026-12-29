import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { tempDir } from '../support/temp-dirs'

const warm = [
  'warm.firstFrameMs\t350',
  'warm.openNoteMs\t490',
  'warm.footprintMB\t165',
  'warm.residentMB\t290',
]
const cold = warm.map((row) => row.replace('warm.', 'cold.'))
const idle = Array.from({ length: 7 }, (_, i) => [
  'idle.footprintMB\t' + (160 + i),
  'idle.residentMB\t' + (210 + i),
]).flat()

// Exercise the exact report writer with synthetic macOS metadata on every platform.
function report(rows: string[], runs = 1, withCold = false) {
  const dir = tempDir('devot-bench-app-')
  for (const command of ['defaults', 'sysctl', 'sw_vers']) {
    writeFileSync(join(dir, command), '#!/bin/sh\necho synthetic\n', { mode: 0o700 })
  }
  const samples = join(dir, 'samples.tsv')
  const out = join(dir, 'results.json')
  writeFileSync(samples, rows.join('\n') + '\n')
  writeFileSync(out, 'previous benchmark')
  const result = spawnSync(
    process.execPath,
    [
      'scripts/bench/app-results.ts',
      samples,
      join(dir, 'Private Build', 'Devot.app'),
      out,
      String(runs),
      withCold ? '1' : '0',
    ],
    { encoding: 'utf8', env: { ...process.env, PATH: dir + delimiter + process.env['PATH'] } },
  )
  return { result, contents: readFileSync(out, 'utf8') }
}

it.each([false, true])(
  'writes a complete app run without its private folder, cold %s',
  (withCold) => {
    const { result, contents } = report([...(withCold ? cold : []), ...warm, ...idle], 1, withCold)
    expect(result.status).toBe(0)
    expect(contents).not.toContain('Private Build')
    const data = JSON.parse(contents)
    expect(data.app).toEqual({ version: 'synthetic', path: 'Devot.app' })
    expect(data.samples['warm.openNoteMs']).toMatchObject({ n: 1, median: 490 })
    expect(data.samples['idle.footprintMB']).toEqual({
      n: 7,
      median: 163,
      min: 160,
      max: 166,
      p90: 166,
    })
    expect('cold.openNoteMs' in data.samples).toBe(withCold)
  },
)

it.each([
  { name: 'no launches', rows: idle },
  {
    name: 'no footprint from the sampler',
    rows: [...warm.slice(0, 2), 'warm.footprintMB\t0', warm[3]!, ...idle],
  },
  { name: 'missing cold sample', rows: [...cold.slice(1), ...warm, ...idle] },
  { name: 'different cold and warm counts', rows: [...cold, ...warm, ...warm, ...idle] },
  { name: 'incomplete idle series', rows: [...warm, ...idle.slice(0, -2)] },
  { name: 'nonnumeric timing', rows: ['warm.firstFrameMs\tNaN', ...warm.slice(1), ...idle] },
  { name: 'note before its frame', rows: ['warm.firstFrameMs\t610', ...warm.slice(1), ...idle] },
  { name: 'extra field', rows: [...warm, ...idle, 'warm.firstFrameMs\t23\tinvalid'] },
])('keeps the last report after $name', ({ rows }) => {
  const { result, contents } = report(
    rows,
    1,
    rows.some((row) => row.startsWith('cold.')),
  )
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('E_PERF_APP_SAMPLES')
  expect(contents).toBe('previous benchmark')
})

it.each([
  { name: 'a whole warm launch missing', runs: 2, withCold: false, rows: [...warm, ...idle] },
  { name: 'the entire cold series missing', runs: 1, withCold: true, rows: [...warm, ...idle] },
  { name: 'unexpected cold launches', runs: 1, withCold: false, rows: [...cold, ...warm, ...idle] },
])('keeps the previous baseline with $name', ({ runs, withCold, rows }) => {
  const { result, contents } = report(rows, runs, withCold)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('E_PERF_APP_SAMPLES')
  expect(contents).toBe('previous benchmark')
})

it('accepts the requested number of cold and warm launches', () => {
  const { result, contents } = report([...cold, ...cold, ...warm, ...warm, ...idle], 2, true)
  expect(result.status).toBe(0)
  const { samples } = JSON.parse(contents)
  expect(samples['cold.openNoteMs'].n).toBe(2)
  expect(samples['warm.openNoteMs'].n).toBe(2)
})

it.each(['0', '-1', '2.5', 'bad'])('refuses %s runs before accessing a built app', (count) => {
  const result = spawnSync('bash', ['scripts/bench/app.sh', '/nonexistent/Devot.app', count], {
    encoding: 'utf8',
  })
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('E_PERF_APP_RUNS')
})
