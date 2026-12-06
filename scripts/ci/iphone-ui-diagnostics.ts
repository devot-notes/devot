import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface Window {
  readonly test: string
  readonly start: string
  readonly end: string
  readonly launch: boolean
}

const STARTED = /^Test Case '-\[([^\]]+)\]' started/
const ACTIVITY = /Start Test at (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d+)/
const FAILED = /^Test Case '-\[([^\]]+)\]' failed \((\d+(?:\.\d+)?) seconds\)/
const LAUNCH =
  /Failed to launch|Failed to terminate|Timed out attempting to launch|does not have a process ID/
const stamp = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ')

export function diagnosticWindows(
  log: string,
  attemptStart: number,
  attemptEnd: number,
  failed: boolean,
): Window[] {
  const windows: Window[] = []
  let test = ''
  let started = NaN
  let launch = false
  let untimed = false
  for (const line of log.split('\n')) {
    const beginning = STARTED.exec(line)
    if (beginning) {
      test = beginning[1]!
      started = NaN
      launch = false
    }
    const activity = ACTIVITY.exec(line)
    if (activity) started = Date.parse(`${activity[1]}T${activity[2]}Z`)
    if (LAUNCH.test(line)) launch = true
    const failure = FAILED.exec(line)
    if (!failure) continue
    if (test !== failure[1] || !Number.isFinite(started)) {
      untimed = true
      continue
    }
    windows.push({
      test,
      start: stamp(Math.max(attemptStart, started - 5_000)),
      end: stamp(Math.min(attemptEnd, started + Number(failure[2]) * 1_000 + 25_000)),
      launch,
    })
  }
  if (untimed || (failed && windows.length === 0))
    windows.push({
      test: 'untimed XCTest failure',
      start: stamp(Math.max(attemptStart, attemptEnd - 120_000)),
      end: stamp(attemptEnd),
      launch: true,
    })
  return windows
}

const appEvidence = (appId: string) => `process == "Devot" AND subsystem == "${appId}" AND (
  eventMessage CONTAINS "I_NOTE_CREATE_" OR eventMessage CONTAINS "I_NEW_NOTE_" OR
  eventMessage CONTAINS "I_IPHONE_UI_STARTUP" OR eventMessage CONTAINS "I_SCREENS_INSTALLED" OR
  eventMessage CONTAINS "W_PHONE_NEW_NOTE_FAILED" OR eventMessage CONTAINS "W_SCREENS_" OR
  eventMessage CONTAINS "E_SCREENS_" OR eventMessage CONTAINS "E_STARTUP_FAILED")`
const launchEvidence = (
  appId: string,
) => `process IN {"testmanagerd", "runningboardd", "SpringBoard", "launchd"} AND
  eventMessage CONTAINS "${appId}" AND NOT eventMessage CONTAINS "DevotUITests.xctrunner" AND (
  eventMessage CONTAINS "Launching ${appId}" OR
  eventMessage CONTAINS "Creating and launching job" OR eventMessage CONTAINS "Now tracking process" OR
  eventMessage CONTAINS "Resuming task" OR eventMessage CONTAINS "reported to RB as running" OR
  eventMessage CONTAINS "Setting client for" OR eventMessage CONTAINS "termination reported" OR
  eventMessage CONTAINS[c] "launch failed" OR eventMessage CONTAINS[c] "timed out")`

export function diagnosticAppLines(log: string, window: Window): string[] {
  const lines: string[] = []
  for (const line of log.split('\n')) {
    try {
      const { ts, msg } = JSON.parse(line) as { ts?: unknown; msg?: unknown }
      if (typeof ts !== 'string' || typeof msg !== 'string') continue
      const second = ts.slice(0, 19).replace('T', ' ')
      if (second < window.start || second > window.end) continue
      if (
        /^(?:I_NOTE_CREATE_|I_NEW_NOTE_|I_IPHONE_UI_STARTUP\b|I_SCREENS_INSTALLED\b|W_PHONE_NEW_NOTE_FAILED\b|[WE]_SCREENS_|E_STARTUP_FAILED\b)/.test(
          msg,
        )
      )
        lines.push(`${ts} ${msg}`)
    } catch {
      // The app may be appending the final line while this is read.
    }
  }
  return lines
}

function readAppLog(device: string, appId: string): string {
  const options = { encoding: 'utf8' as const, timeout: 5_000 }
  const container = spawnSync(
    'xcrun',
    ['simctl', 'get_app_container', device, appId, 'data'],
    options,
  ).stdout?.trim()
  if (!container) return ''
  const file = spawnSync(
    'find',
    [container, '-path', '*/logs/devot.log', '-print', '-quit'],
    options,
  ).stdout?.trim()
  try {
    return file ? readFileSync(file, 'utf8') : ''
  } catch {
    return ''
  }
}

function printEvidence(device: string, appId: string, window: Window, appLog: string) {
  console.log(`Simulator evidence for ${window.test} (${window.start}–${window.end} UTC):`)
  const result = spawnSync(
    'xcrun',
    [
      'simctl',
      'spawn',
      device,
      'log',
      'show',
      '--start',
      window.start,
      '--end',
      window.end,
      '--style',
      'compact',
      '--timezone',
      'UTC',
      '--info',
      '--debug',
      '--predicate',
      window.launch ? `(${launchEvidence(appId)}) OR (${appEvidence(appId)})` : appEvidence(appId),
    ],
    {
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, SIMCTL_CHILD_TZ: 'UTC' },
    },
  )
  const lines = (result.stdout ?? '').split('\n').filter((line) => /^\d{4}-\d\d-\d\d /.test(line))
  if (lines.length <= 45) {
    for (const line of lines) console.log(line.slice(0, 550))
  } else {
    for (const line of lines.slice(0, 30)) console.log(line.slice(0, 550))
    console.log(`… ${lines.length - 45} earlier/later events omitted …`)
    for (const line of lines.slice(-15)) console.log(line.slice(0, 550))
  }
  if (result.status !== 0) console.log('Simulator log query did not complete.')
  else if (!lines.length) console.log('No matching launch or Devot diagnostic events.')
  const app = diagnosticAppLines(appLog, window)
  if (app.length) {
    console.log('Devot log (app timestamps):')
    for (const line of app.slice(-40)) console.log(line.slice(0, 550))
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , path, device, appId, start, status] = process.argv
  if (!path || !device || !appId || !/^[\w.-]+$/.test(appId) || !start || !status)
    throw new Error('E_IPHONE_UI_DIAGNOSTICS_USAGE')
  const log = readFileSync(path, 'utf8')
  const windows = diagnosticWindows(log, Number(start) * 1_000, Date.now(), status !== '0')
  const appLog = windows.length ? readAppLog(device, appId) : ''
  for (const window of windows) printEvidence(device, appId, window, appLog)
}
