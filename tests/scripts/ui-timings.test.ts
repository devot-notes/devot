import { spawnSync } from 'node:child_process'
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { readDurations } from '../../scripts/ci/durations'
import { planUi } from '../../scripts/ci/ui-plan'
import { uiDurations } from '../../scripts/ci/ui-timings'
import { tempDir } from '../support/temp-dirs'

it('combines nested shard reports and counts retries as execution cost', () => {
  expect(
    uiDurations([
      {
        suites: [
          {
            suites: [
              {
                specs: [
                  {
                    file: 'ui/preview.spec.ts',
                    tests: [
                      {
                        results: [
                          { status: 'failed', duration: 5000 },
                          { status: 'passed', duration: 900 },
                        ],
                      },
                      { results: [{ status: 'skipped', duration: 100 }] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        suites: [
          {
            specs: [
              {
                file: 'tests/ui/preview.spec.ts',
                tests: [{ results: [{ status: 'passed', duration: 600 }] }],
              },
              {
                file: 'ui-csp/csp.spec.ts',
                tests: [{ results: [{ status: 'passed', duration: 250 }] }],
              },
              {
                file: 'core/preview.test.ts',
                tests: [{ results: [{ status: 'passed', duration: 1000 }] }],
              },
            ],
          },
        ],
      },
    ]),
  ).toEqual({ 'tests/ui-csp/csp.spec.ts': 250, 'tests/ui/preview.spec.ts': 6500 })
})

it.each([-1, NaN, Infinity])('refuses invalid execution durations: %s', (duration) => {
  expect(() =>
    uiDurations([
      {
        suites: [
          {
            specs: [
              { file: 'ui/notes.spec.ts', tests: [{ results: [{ status: 'passed', duration }] }] },
            ],
          },
        ],
      },
    ]),
  ).toThrow('E_UI_DURATION_INVALID')
})

function record(cwd: string, cache: string, samples: [string, number, string?][]) {
  const report = join(dirname(cache), 'report.json')
  const specs = samples.map(([file, duration, status = 'passed']) => ({
    file,
    tests: [{ results: [{ status, duration }] }],
  }))
  writeFileSync(report, JSON.stringify({ suites: [{ specs }] }))
  return spawnSync(process.execPath, [resolve('scripts/ci/ui-timings.ts'), cache, report], {
    cwd,
    encoding: 'utf8',
  })
}

it.each(['missing', 'partial', 'broken'])(
  'restores the full shard plan from a single measurement and a %s cache',
  (state) => {
    const cache = join(tempDir('devot-ui-timings-'), 'ui.json')
    const files = globSync(['tests/ui/**/*.spec.ts', 'tests/ui-csp/**/*.spec.ts'])
    const baseline = readDurations('scripts/ci/ui-durations.json')
    const fastest = files
      .filter((file) => file.startsWith('tests/ui/') && baseline[file])
      .sort((a, b) => baseline[a]! - baseline[b]!)[0]!
    if (state === 'partial') writeFileSync(cache, JSON.stringify({ [fastest]: baseline[fastest] }))
    if (state === 'broken') writeFileSync(cache, '{')
    const result = record(process.cwd(), cache, [[fastest, baseline[fastest]!]])
    expect(result.status).toBe(0)
    expect(result.stderr.includes('E_DURATIONS_UNREADABLE')).toBe(state === 'broken')
    const next = readDurations(cache)
    expect(planUi([], files, true, next)).toEqual(planUi([], files, true, baseline))
  },
)

it('updates measured specs, retains omitted costs and drops deleted or unknown paths', () => {
  const root = tempDir('devot-ui-timings-')
  const cache = join(root, 'ui.json')
  mkdirSync(join(root, 'tests/ui'), { recursive: true })
  mkdirSync(join(root, 'tests/ui-csp'))
  for (const file of ['measured', 'omitted', 'skipped', 'zero', 'unknown-cost']) {
    writeFileSync(join(root, `tests/ui/${file}.spec.ts`), '')
  }
  writeFileSync(join(root, 'tests/ui-csp/csp.spec.ts'), '')
  writeFileSync(
    cache,
    JSON.stringify({
      'tests/ui/measured.spec.ts': 200,
      'tests/ui/omitted.spec.ts': 300,
      'tests/ui/skipped.spec.ts': 400,
      'tests/ui/zero.spec.ts': 500,
      'tests/ui/deleted.spec.ts': 600,
      'tests/ui-csp/csp.spec.ts': 700,
    }),
  )
  const result = record(root, cache, [
    ['ui/measured.spec.ts', 20, 'failed'],
    ['ui/measured.spec.ts', 30],
    ['ui/skipped.spec.ts', 90, 'skipped'],
    ['ui/zero.spec.ts', 0],
    ['ui/unknown-cost.spec.ts', 0],
    ['ui/deleted.spec.ts', 70],
    ['ui/../outside.spec.ts', 80],
  ])
  expect(result.status).toBe(0)
  expect(readDurations(cache)).toEqual({
    'tests/ui/measured.spec.ts': 50,
    'tests/ui/omitted.spec.ts': 300,
    'tests/ui/skipped.spec.ts': 400,
    'tests/ui/zero.spec.ts': 500,
    'tests/ui-csp/csp.spec.ts': 700,
  })
})

it('refuses a report without fresh usable measurements and leaves the cache untouched', () => {
  const root = tempDir('devot-ui-timings-')
  const cache = join(root, 'ui.json')
  mkdirSync(join(root, 'tests/ui'), { recursive: true })
  writeFileSync(join(root, 'tests/ui/kept.spec.ts'), '')
  const previous = JSON.stringify({ 'tests/ui/kept.spec.ts': 300 })
  writeFileSync(cache, previous)
  const result = record(root, cache, [
    ['ui/kept.spec.ts', 20, 'skipped'],
    ['ui/kept.spec.ts', 0],
    ['ui/deleted.spec.ts', 70],
  ])
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('E_UI_TIMINGS_EMPTY')
  expect(readFileSync(cache, 'utf8')).toBe(previous)
})

it.each(['empty', 'partial'])(
  'plans from a restored %s UI cache before the next report',
  (kind) => {
    const root = tempDir('devot-ui-plan-')
    const cache = join(root, 'ui.json')
    const baseline = readDurations('scripts/ci/ui-durations.json')
    const files = Object.keys(baseline)
      .filter((file) => file.startsWith('tests/ui/'))
      .sort((a, b) => baseline[b]! - baseline[a]!)
      .slice(0, 20)
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), '')
    }
    // The latest measurement must win even when it changes which file goes first.
    const restored = kind === 'empty' ? {} : { [files[0]!]: 1 }
    const original = JSON.stringify(restored)
    writeFileSync(cache, original)
    const result = spawnSync(process.execPath, [resolve('scripts/ci/ui-plan.ts'), '--full'], {
      cwd: root,
      input: '',
      encoding: 'utf8',
      env: { ...process.env, DEVOT_UI_DURATIONS: cache, GITHUB_STEP_SUMMARY: '' },
    })
    expect(result.status).toBe(0)
    const line = result.stdout.split('\n').find((row) => row.startsWith('ui_matrix='))
    expect(JSON.parse(line!.slice('ui_matrix='.length))).toEqual(
      planUi([], files, true, { ...baseline, ...restored }).matrix,
    )
    expect(readFileSync(cache, 'utf8')).toBe(original)
  },
)
