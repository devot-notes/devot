import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { diagnosticAppLines, diagnosticWindows } from '../../scripts/ci/iphone-ui-diagnostics'

const attemptStart = Date.parse('2026-12-01T03:40:00Z')
const attemptEnd = Date.parse('2026-12-01T03:53:03Z')

it('uses XCTest activity time, not when CI prints buffered output', () => {
  const log = [
    "Test Case '-[DevotUITests.EditorBarsTests testFind]' started (Iteration 1 of 2).",
    '    t =     0.00s Start Test at 2026-12-01 03:41:58.333',
    'EditorBarsTests.swift:54: error: XCTAssertTrue failed',
    "Test Case '-[DevotUITests.EditorBarsTests testFind]' failed (57.756 seconds).",
    "Test Case '-[DevotUITests.EditorBarsTests testFind]' passed (49.563 seconds).",
    "Test Case '-[DevotUITests.EditorTests testALink]' started (Iteration 1 of 2).",
    '    t =     0.00s Start Test at 2026-12-01 03:47:23.764',
    '<unknown>:0: error: Failed to launch io.github.jma49.devot: Timed out attempting to launch app.',
    "Test Case '-[DevotUITests.EditorTests testALink]' failed (30.902 seconds).",
  ].join('\n')
  expect(diagnosticWindows(log, attemptStart, attemptEnd, false)).toEqual([
    {
      test: 'DevotUITests.EditorBarsTests testFind',
      start: '2026-12-01 03:41:53',
      end: '2026-12-01 03:43:21',
      launch: false,
    },
    {
      test: 'DevotUITests.EditorTests testALink',
      start: '2026-12-01 03:47:18',
      end: '2026-12-01 03:48:19',
      launch: true,
    },
  ])
})

it('queries simulator process events for a failed termination', () => {
  const log = [
    "Test Case '-[DevotUITests.EditorTests testALink]' started.",
    '    t =     0.00s Start Test at 2026-12-01 03:47:23.764',
    '<unknown>:0: error: Failed to terminate io.github.jma49.devot: Timed out attempting to terminate app.',
    "Test Case '-[DevotUITests.EditorTests testALink]' failed (60.902 seconds).",
  ].join('\n')
  expect(diagnosticWindows(log, attemptStart, attemptEnd, true)).toEqual([
    {
      test: 'DevotUITests.EditorTests testALink',
      start: '2026-12-01 03:47:18',
      end: '2026-12-01 03:48:49',
      launch: true,
    },
  ])
})

it('falls back to a bounded window for an untimed failure, but not for green runs', () => {
  expect(diagnosticWindows('', attemptStart, attemptEnd, false)).toEqual([])
  expect(diagnosticWindows('** TEST EXECUTE FAILED **', attemptStart, attemptEnd, true)).toEqual([
    {
      test: 'untimed XCTest failure',
      start: '2026-12-01 03:51:03',
      end: '2026-12-01 03:53:03',
      launch: true,
    },
  ])
})

it('collects evidence before a script retry and also examines the retry log', () => {
  const script = readFileSync('scripts/ci/iphone-ui-tests.sh', 'utf8')
  const first = script.indexOf('test_diagnostics "$log" "$start" "$status"')
  const retry = script.indexOf('test_diagnostics "$log.retry" "$start" "$status"')
  expect(first).toBeGreaterThan(-1)
  expect(first).toBeLessThan(script.indexOf('echo "retry: $again"'))
  expect(retry).toBeGreaterThan(script.indexOf('-resultBundlePath "$retry_results"'))
  expect(retry).toBeLessThan(script.indexOf('rm -f "$log.retry"'))
})

it('only prints the allowlisted app diagnostics in the failed test window', () => {
  const entry = (ts: string, msg: string) => JSON.stringify({ ts, msg })
  const log = [
    entry('2026-12-01T03:40:02.000Z', 'I_NOTE_CREATE_HUB id=42 route=queue'),
    entry('2026-12-01T03:52:01.000Z', 'I_NOTE_CREATE_HUB id=43 route=forward'),
    entry('2026-12-01T03:52:02.000Z', 'I_UNRELATED something private'),
    entry('2026-12-01T03:52:03.000Z', 'I_NEW_NOTE_COVER_ARM turn=1'),
    '{"truncated":',
  ].join('\n')
  expect(
    diagnosticAppLines(log, {
      test: 'untimed XCTest failure',
      start: '2026-12-01 03:51:03',
      end: '2026-12-01 03:53:03',
      launch: true,
    }),
  ).toEqual([
    '2026-12-01T03:52:01.000Z I_NOTE_CREATE_HUB id=43 route=forward',
    '2026-12-01T03:52:03.000Z I_NEW_NOTE_COVER_ARM turn=1',
  ])
})
