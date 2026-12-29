import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { fullRunPassed } from '../../scripts/ci/full-run'

type Step = { id?: string; run?: string; env?: Record<string, string> }
type Job = {
  if?: string
  name?: string
  needs?: string[]
  outputs?: Record<string, string>
  steps: Step[]
}
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
  on: Record<string, unknown>
  jobs: Record<string, Job>
}
const diff = ci.jobs['changes']!.steps.find((step) => step.id === 'diff')?.run ?? ''

it('runs every test nightly, so what a pull request and the queue leave out still fails within a day', () => {
  expect(ci.on['schedule']).toEqual([{ cron: expect.stringMatching(/^\d+ \d+ \* \* \*$/) }])
})

it("plans a merge queue entry like its pull request, and a release pull request's entry in full", () => {
  // The base is main, so every pull request queued ahead in the same group is planned too.
  expect(diff).toContain(
    'elif [ "$EVENT" = merge_group ] && git fetch --no-tags --depth=1 origin "$QUEUE_BASE" && release=$(git diff --name-only "$QUEUE_BASE" HEAD -- release-version) && [ -z "$release" ]; then',
  )
  expect(diff).toContain(
    'git diff --no-renames --name-only "$plan_base" HEAD | sh scripts/ci/changed-code.sh',
  )
  const changes = ci.jobs['changes']!.steps.find((step) => step.id === 'diff')!
  expect(changes.env?.['QUEUE_BASE']).toBe('${{ github.event.merge_group.base_sha }}')
  expect(ci.jobs['changes']!.outputs?.['full']).toBe('${{ steps.diff.outputs.full }}')
  expect(diff.match(/echo full=true >> "\$GITHUB_OUTPUT"/g)).toHaveLength(2)
})

it('runs the macOS 15 Intel tests in full runs only', () => {
  expect(ci.jobs['mac-compat']!.if).toContain("needs.changes.outputs.full == 'true'")
})

it('marks a run that tested everything and passed, which a release requires', () => {
  const job = ci.jobs['full-run']!
  expect(job.name).toBe('Full run')
  expect(job.needs).toEqual(['changes', 'policy', 'web', 'rust'])
  expect(job.if).toBe("${{ always() && needs.changes.outputs.full == 'true' }}")
  expect(job.steps[0]!.run).toContain(
    '[ "$POLICY" = success ] && [ "$WEB" = success ] && [ "$RUST" = success ]',
  )
  for (const workflow of ['release.yml', 'app-store.yml']) {
    const text = readFileSync(`.github/workflows/${workflow}`, 'utf8')
    expect({
      workflow,
      gate: text.includes('green=$(node scripts/ci/full-run.ts "$sha")'),
    }).toEqual({
      workflow,
      gate: true,
    })
  }
})

it("counts a run as full only by its own Full run job's latest attempt, in a run of main's ci.yml", async () => {
  const full = { name: 'Full run', conclusion: 'success' }
  const check = (
    runs: {
      event: string
      head_branch: string
      path: string
      conclusion: string | null
      jobs: (typeof full)[]
    }[],
  ) => fullRunPassed(runs, async (run) => run.jobs)
  const main = {
    event: 'push',
    head_branch: 'main',
    path: '.github/workflows/ci.yml',
    conclusion: 'success',
  }
  expect(
    await check([
      { ...main, jobs: [{ name: 'web', conclusion: 'success' }] },
      { ...main, jobs: [full] },
    ]),
  ).toBe(true)
  expect(await check([{ ...main, jobs: [{ ...full, conclusion: 'failure' }] }])).toBe(false)
  expect(await check([{ ...main, jobs: [{ ...full, conclusion: 'skipped' }] }])).toBe(false)
  // Run 52429682104 had a green marker even though its iPhone build never got a runner.
  for (const conclusion of ['failure', 'cancelled', 'timed_out', null]) {
    expect(await check([{ ...main, conclusion, jobs: [full] }])).toBe(false)
  }
  expect(
    await check([
      { ...main, conclusion: 'failure', jobs: [full] },
      { ...main, jobs: [{ ...full, conclusion: 'skipped' }] },
    ]),
  ).toBe(false)
  expect(await check([])).toBe(false)
  // A pull request's run, or one from another branch, runs a workflow file that branch chose.
  for (const run of [
    { event: 'pull_request', head_branch: 'main' },
    { event: 'workflow_dispatch', head_branch: 'topic' },
    { event: 'merge_group', head_branch: 'gh-readonly-queue/other/pr-1-abc' },
    { event: 'push', head_branch: 'main', path: '.github/workflows/other.yml' },
  ])
    expect(await check([{ ...main, ...run, jobs: [full] }])).toBe(false)
  for (const run of [
    { event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-1-abc' },
    { event: 'schedule', head_branch: 'main' },
    { event: 'workflow_dispatch', head_branch: 'main' },
  ])
    expect(await check([{ ...main, ...run, jobs: [full] }])).toBe(true)
})

type Check = 'full-run' | 'queue-tested'

// Exercise the exact commands called by the workflows, with no token or network.
function checkRuns(check: Check, runs: { conclusion: string | null; passed: boolean | null }[]) {
  const queue = check === 'queue-tested'
  const query = queue ? 'event=merge_group&head_sha=abc&per_page=5' : 'head_sha=abc&per_page=100'
  const gates = queue ? ['policy', 'web', 'rust'] : ['Full run']
  const replies: Record<string, unknown> = {}
  const found = runs.map(({ conclusion, passed }, index) => {
    const id = 10 - index
    const jobs = gates.map((name) => ({ name, conclusion: passed ? 'success' : 'skipped' }))
    replies['/repos/o/r/actions/runs/' + id + '/jobs?per_page=100&page=1'] =
      passed === null ? null : { jobs }
    return {
      id,
      event: 'merge_group',
      head_branch: 'gh-readonly-queue/main/pr-1-abc',
      path: '.github/workflows/ci.yml',
      conclusion,
    }
  })
  replies['/repos/o/r/actions/workflows/ci.yml/runs?' + query] = { workflow_runs: found }
  const stub = `
    const replies = ${JSON.stringify(replies)}
    globalThis.fetch = async url => {
      const { pathname, search } = new URL(url)
      const reply = replies[pathname + search]
      if (reply === undefined) throw new Error('Unexpected request')
      return reply === null ? new Response(null, { status: 404 }) : Response.json(reply)
    }
  `
  return spawnSync(
    process.execPath,
    [
      '--import=data:text/javascript,' + encodeURIComponent(stub),
      'scripts/ci/' + check + '.ts',
      ...(queue ? [] : ['abc']),
    ],
    {
      encoding: 'utf8',
      input: 'src/core/notes.ts\n',
      env: { GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'abc' },
    },
  )
}

for (const check of ['full-run', 'queue-tested'] as const) {
  const fallback = check === 'full-run' ? 'false\n' : ''
  it(check + ' refuses successful jobs in a failed workflow', () => {
    expect(checkRuns(check, [{ conclusion: 'failure', passed: true }])).toMatchObject({
      status: 0,
      stdout: fallback,
      stderr: '',
    })
  })
  it(check + ' stops at a verified run even if the next job list is gone', () => {
    const found = checkRuns(check, [
      { conclusion: 'success', passed: false },
      { conclusion: 'success', passed: true },
      { conclusion: 'success', passed: null },
    ])
    expect(found).toMatchObject({
      status: 0,
      stdout: check === 'full-run' ? 'true\n' : '9\n',
      stderr: '',
    })
  })
  it(check + ' still fails closed if a lookup failed before a match', () => {
    const error = checkRuns(check, [
      { conclusion: 'success', passed: null },
      { conclusion: 'success', passed: true },
    ])
    expect(error.stdout).toBe(fallback)
    expect(error.stderr).toContain('status=404')
  })
}
