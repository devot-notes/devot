import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { staleRuns } from '../../scripts/ci/queue-prune'

type Job = { if?: string; permissions?: Record<string, string>; steps: { run?: string }[] }
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Job> }

const live = new Set(['gh-readonly-queue/main/pr-2-bbb'])

it('cancels only merge queue runs whose queue branch is gone', () => {
  const runs = [
    { id: 1, head_branch: 'gh-readonly-queue/main/pr-1-aaa' },
    { id: 2, head_branch: 'gh-readonly-queue/main/pr-2-bbb' },
    { id: 3, head_branch: 'feature' },
    { id: 4, head_branch: null },
  ]
  expect(staleRuns(runs, live, 99)).toEqual([1])
})

it('never cancels the run that is pruning', () => {
  expect(staleRuns([{ id: 7, head_branch: 'gh-readonly-queue/main/pr-1-aaa' }], live, 7)).toEqual(
    [],
  )
})

it('selects a stale run once when it started between the two status snapshots', () => {
  const run = { id: 1, head_branch: 'gh-readonly-queue/main/pr-1-aaa' }
  expect(staleRuns([run, { ...run }], live, 99)).toEqual([1])
})

it('requests each cancellation once and reports only accepted requests after a conflict', () => {
  const stub = `
    const queue = 'gh-readonly-queue/main/'
    const run = id => ({ id, head_branch: queue + 'pr-' + id })
    globalThis.fetch = async (url, options) => {
      const path = new URL(url).pathname
      if (options.method === 'POST') {
        console.log('POST ' + path)
        return new Response(null, { status: path.endsWith('/1/cancel') ? 409 : 202 })
      }
      if (path.endsWith('/git/matching-refs/heads/gh-readonly-queue/'))
        return Response.json([{ ref: 'refs/heads/' + queue + 'pr-2' }])
      const status = new URL(url).searchParams.get('status')
      if (status === 'queued') return Response.json({ workflow_runs: [run(1), run(2)] })
      if (status === 'in_progress') return Response.json({ workflow_runs: [run(1), run(3), run(99)] })
      throw new Error('Unexpected request')
    }
  `
  const check = spawnSync(
    process.execPath,
    [`--import=data:text/javascript,${encodeURIComponent(stub)}`, 'scripts/ci/queue-prune.ts'],
    { encoding: 'utf8', env: { GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '99' } },
  )
  expect(check.status).toBe(0)
  expect(check.stdout.trim().split('\n')).toEqual([
    'POST /repos/o/r/actions/runs/1/cancel',
    'POST /repos/o/r/actions/runs/3/cancel',
    'cancellation requested run=3',
  ])
  expect(check.stderr.trim()).toBe('E_QUEUE_PRUNE_CANCEL run=1')
})

it('prunes from every merge queue run, with leave to cancel runs', () => {
  const job = ci.jobs['queue-prune']!
  expect(job.if).toContain("github.event_name == 'merge_group'")
  expect(job.permissions).toEqual({ actions: 'write' })
  expect(job.steps.some((step) => step.run === 'node scripts/ci/queue-prune.ts')).toBe(true)
})
