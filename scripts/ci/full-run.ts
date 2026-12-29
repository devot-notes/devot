import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { github, repoPath, runJobs } from './github.ts'

const API = 'E_FULL_RUN_API'

// Release gate helper for release.yml and app-store.yml: prints whether a CI run on the given
// commit tested everything and passed, which its `Full run` job marks (.github/workflows/ci.yml).
// The jobs endpoint returns a run's latest attempt, so a run whose failed jobs passed when run again
// counts.

type Job = { name: string; conclusion: string | null }
type Run = {
  event: string
  head_branch: string | null
  path: string
  conclusion: string | null
}

// A pull request's run uses the workflow file of its own merge commit, so its jobs prove nothing:
// only runs of main's ci.yml count.
function eligible(run: Run) {
  // Older gates could mark a failed run as full when Actions abandoned a required job.
  if (run.conclusion !== 'success' || run.path !== '.github/workflows/ci.yml') return false
  if (run.event === 'merge_group')
    return run.head_branch?.startsWith('gh-readonly-queue/main/') ?? false
  return ['push', 'schedule', 'workflow_dispatch'].includes(run.event) && run.head_branch === 'main'
}

export async function fullRunPassed<T extends Run>(
  runs: readonly T[],
  jobsFor: (run: T) => Promise<readonly Job[]>,
) {
  for (const run of runs) {
    if (!eligible(run)) continue
    const jobs = await jobsFor(run)
    if (jobs.some((job) => job.name === 'Full run' && job.conclusion === 'success')) return true
  }
  return false
}

async function main(sha: string) {
  const { workflow_runs } = await github<{
    workflow_runs: (Run & { id: number })[]
  }>(repoPath(`/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`), API)
  const passed = await fullRunPassed(workflow_runs, (run) => runJobs<Job>(run.id, API))
  console.log(String(passed))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv[2] ?? '').catch((error: Error) => {
    console.error(error.message.startsWith('E_') ? error.message : 'E_FULL_RUN_FAILED')
    console.log('false')
  })
}
