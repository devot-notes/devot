import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Seen, waitFor } from './wait-for-artifact.ts'
import { github } from './github.ts'

// CI helper: waits until another job of this run holds a runner, so the jobs that need this one
// take a runner only after it does. The account runs five macOS jobs at a time: the iPhone UI
// shards started beside the app build took runners while the build was still queued and held them
// for up to 45 minutes waiting for its artifact. `node scripts/ci/wait-for-job-start.ts <job name>`,
// with the run from GITHUB_REPOSITORY, GITHUB_RUN_ID and GITHUB_TOKEN (`actions: read`).

type Job = { name: string; status: string; conclusion: string | null; steps?: unknown[] }

export function startState(job: Job | undefined): Seen {
  // Actions completes a queued build it cancelled without assigning a runner. No step could
  // have uploaded the app. A build that ran steps may have uploaded it before a later failure.
  if (job?.status === 'completed' && job.conclusion !== 'success' && job.steps?.length === 0) {
    return { artifact: false, conclusion: job.conclusion ?? 'unknown' }
  }
  // waitFor's "artifact" stands for the started job here.
  return {
    artifact: job?.status === 'in_progress' || job?.status === 'completed',
    conclusion: undefined,
  }
}

async function main() {
  const [job] = process.argv.slice(2)
  const repo = process.env['GITHUB_REPOSITORY']
  const run = process.env['GITHUB_RUN_ID']
  if (!job || !repo || !run) throw new Error('E_WAIT_JOB_ARGS')
  const look = async () => {
    const { jobs } = await github<{ jobs: Job[] }>(
      `/repos/${repo}/actions/runs/${run}/jobs?filter=latest&per_page=100`,
      'E_WAIT_JOB_API',
    )
    return startState(jobs.find((j) => j.name === job))
  }
  const result = await waitFor(
    look,
    { everyMs: 10_000, limitMs: 110 * 60_000 },
    (ms) => new Promise((done) => setTimeout(done, ms)),
    (error) =>
      console.log(`${job}: a request failed (${error instanceof Error ? error.name : 'error'})`),
  )
  const seconds = Math.round(result.waitedMs / 1000)
  if (result.verdict === 'ready') return console.log(`${job}: started after ${seconds}s`)
  const why = result.verdict === 'failed' ? `conclusion=${result.conclusion}` : 'timeout'
  console.error(`E_WAIT_JOB_NOT_STARTED ${why} waited=${seconds}s`)
  process.exit(1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
