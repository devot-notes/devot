// Summarizes the samples of scripts/bench/app.sh into docs/benchmarks/app-results.json.
// usage: node scripts/bench/app-results.ts <samples.tsv> <Devot.app> <out.json> <runs> <cold:0|1>
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { arch, cpus, release, totalmem } from 'node:os'
import { basename, join } from 'node:path'
import { summarize, type Summary } from './stats.ts'

const [samples, app, out, expected, cold] = process.argv.slice(2)
if (!samples || !app || !out || !expected || (cold !== '0' && cold !== '1'))
  throw new Error('usage: app-results.ts <samples.tsv> <Devot.app> <out.json> <runs> <cold:0|1>')

const read = (command: string, argv: string[]) =>
  execFileSync(command, argv, { encoding: 'utf8' }).trim()

// A missing footprint line and a failed RSS read can both yield zero. Reject incomplete
// launches before the writer replaces a previously measured device baseline.
const invalid = 'E_PERF_APP_SAMPLES'
const groups = new Map<string, number[]>()
for (const line of readFileSync(samples, 'utf8').split(/\r?\n/)) {
  if (!line) continue
  const [metric, raw, extra] = line.split('\t')
  const value = Number(raw)
  if (
    !metric ||
    extra !== undefined ||
    !raw ||
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(value) ||
    value <= 0
  )
    throw new Error(invalid)
  const values = groups.get(metric) ?? []
  values.push(value)
  groups.set(metric, values)
}

const summaries: Record<string, Summary> = {}
function series(metric: string, count: number) {
  const values = groups.get(metric)
  if (!values || values.length !== count) throw new Error(invalid)
  summaries[metric] = summarize(values)
  return values
}

// Infer nothing from the rows: an entire launch or all cold samples can be missing.
const runs = Number(expected)
if (!/^[1-9][0-9]*$/.test(expected) || !Number.isSafeInteger(runs)) throw new Error(invalid)
for (const kind of ['cold', 'warm']) {
  if (kind === 'cold' && cold === '0') continue
  const frames = series(kind + '.firstFrameMs', runs)
  const notes = series(kind + '.openNoteMs', runs)
  if (frames.some((frame, i) => frame > notes[i]!)) throw new Error(invalid)
  series(kind + '.footprintMB', runs)
  series(kind + '.residentMB', runs)
}
// app.sh samples every ten seconds from 30 through 90 seconds inclusive.
series('idle.footprintMB', 7)
series('idle.residentMB', 7)
if (groups.size !== Object.keys(summaries).length) throw new Error(invalid)

const results = {
  generatedAt: new Date().toISOString(),
  app: {
    version: read('defaults', ['read', join(app, 'Contents/Info'), 'CFBundleShortVersionString']),
    path: basename(app),
  },
  machine: {
    model: read('sysctl', ['-n', 'hw.model']),
    cpu: read('sysctl', ['-n', 'machdep.cpu.brand_string']),
    cores: cpus().length,
    memoryGB: Math.round(totalmem() / 2 ** 30),
    os: `macOS ${read('sw_vers', ['-productVersion'])} (Darwin ${release()}, ${arch()})`,
  },
  samples: summaries,
}
writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`)
console.log(`wrote ${out}`)
