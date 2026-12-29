import { globSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readUiDurations } from './durations.ts'

interface Suite {
  suites?: Suite[]
  specs?: {
    file: string
    tests: { results: { duration: number; status: string }[] }[]
  }[]
}

export function uiDurations(reports: { suites: Suite[] }[]): Record<string, number> {
  const durations = new Map<string, number>()
  const visit = (suite: Suite) => {
    for (const spec of suite.specs ?? []) {
      const file = spec.file.startsWith('tests/') ? spec.file : `tests/${spec.file}`
      if (!/^tests\/ui(?:-csp)?\/[^\n]+\.spec\.ts$/.test(file)) continue
      for (const test of spec.tests) {
        for (const result of test.results) {
          if (result.status === 'skipped') continue
          if (!Number.isFinite(result.duration) || result.duration < 0)
            throw new Error('E_UI_DURATION_INVALID')
          // Zero adds no work and would make readDurations reject the entire cache.
          if (result.duration === 0) continue
          durations.set(file, (durations.get(file) ?? 0) + result.duration)
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child)
  }
  for (const report of reports) for (const suite of report.suites) visit(suite)
  return Object.fromEntries([...durations].sort(([a], [b]) => a.localeCompare(b)))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [output, ...inputs] = process.argv.slice(2)
  if (!output || !inputs.length) throw new Error('E_UI_TIMINGS_ARGUMENTS')
  const measured = uiDurations(inputs.map((file) => JSON.parse(readFileSync(file, 'utf8'))))
  const files = globSync(['tests/ui/**/*.spec.ts', 'tests/ui-csp/**/*.spec.ts'])
  if (!files.some((file) => measured[file] !== undefined)) throw new Error('E_UI_TIMINGS_EMPTY')
  const recorded = { ...readUiDurations(output), ...measured }
  const durations: Record<string, number> = {}
  for (const file of files.sort((a, b) => a.localeCompare(b))) {
    const ms = recorded[file]
    if (ms !== undefined) durations[file] = ms
  }
  writeFileSync(output, `${JSON.stringify(durations, null, 2)}\n`)
}
