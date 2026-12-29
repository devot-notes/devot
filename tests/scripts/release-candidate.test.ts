import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { candidateArgs, candidateRun } from '../../scripts/release/candidate'
import { versionFromTag } from '../../scripts/release/release'

type Job = {
  if?: string
  needs?: string[]
  outputs?: Record<string, string>
  steps: { id?: string; if?: string; run?: string; uses?: string; with?: Record<string, string> }[]
}
const release = parse(readFileSync('.github/workflows/release.yml', 'utf8')) as {
  on: { push: { tags: string[]; branches: string[]; paths: string[] } }
  jobs: Record<string, Job>
}
const app = { name: 'app', expired: false }

function candidateCli(workflow: string, needed: string[], artifacts: ((typeof app)[] | null)[]) {
  const replies: Record<string, unknown> = {}
  const runs = artifacts.map((batch, index) => {
    const id = 10 - index
    replies[`/repos/o/r/actions/runs/${id}/artifacts?per_page=100`] = batch && { artifacts: batch }
    return { id }
  })
  replies[
    `/repos/o/r/actions/workflows/${workflow}/runs?event=push&branch=main&status=success&head_sha=abc&per_page=5`
  ] = { workflow_runs: runs }
  const fixture = `
    const replies = ${JSON.stringify(replies)}
    globalThis.fetch = async url => {
      const { pathname, search } = new URL(url)
      const reply = replies[pathname + search]
      if (reply === undefined) throw new Error('Unexpected request')
      return reply === null ? new Response(null, { status: 404 }) : Response.json(reply)
    }
  `
  const flags = workflow === 'release.yml' ? [] : ['--workflow', workflow]
  return spawnSync(
    process.execPath,
    [
      '--import=data:text/javascript,' + encodeURIComponent(fixture),
      'scripts/release/candidate.ts',
      ...flags,
      'abc',
      ...needed,
    ],
    { encoding: 'utf8', env: { GITHUB_REPOSITORY: 'o/r' } },
  )
}

it.each([
  ['release.yml', 'app'],
  ['app-store.yml', 'archive'],
])('%s keeps the newest usable candidate even if an older run is gone', (workflow, name) => {
  const run = candidateCli(
    workflow,
    [name],
    [[{ name, expired: true }], [{ name, expired: false }], null],
  )
  expect(run).toMatchObject({ status: 0, stdout: '9\n', stderr: '' })
})

it('falls back to a build on a lookup error before a match or when no run has all artifacts', () => {
  const error = candidateCli('release.yml', ['app'], [null, [app]])
  expect(error).toMatchObject({ status: 0, stdout: '' })
  expect(error.stderr).toContain('E_RELEASE_CANDIDATE_API status=404')
  const missing = candidateCli(
    'release.yml',
    ['app', 'extra'],
    [[app], [{ ...app, name: 'extra' }]],
  )
  expect(missing).toMatchObject({ status: 0, stdout: '' })
  expect(missing.stderr).toContain('::notice::E_RELEASE_NO_CANDIDATE')
})

it('names the next release in release-version, a version a tag can carry', () => {
  const version = readFileSync('release-version', 'utf8').trim()
  expect(versionFromTag(`v${version}`)).toBe(version)
})

it('takes the newest candidate built on the tagged commit whose app is still kept', async () => {
  const runs = [{ id: 3 }, { id: 2 }, { id: 1 }]
  const artifacts: Record<number, (typeof app)[]> = {
    3: [{ ...app, expired: true }],
    2: [{ name: 'extra', expired: false }, app],
    1: [app],
  }
  const requested: number[] = []
  const artifactsFor = async (id: number) => {
    requested.push(id)
    return artifacts[id]!
  }
  expect(await candidateRun(runs, ['app'], artifactsFor)).toBe(2)
  expect(requested).toEqual([3, 2])
  expect(await candidateRun(runs, ['app', 'extra'], artifactsFor)).toBe(2)
  expect(await candidateRun([{ id: 1 }], ['app', 'extra'], artifactsFor)).toBeUndefined()
  expect(await candidateRun([{ id: 3 }], ['app'], artifactsFor)).toBeUndefined()
  expect(await candidateRun([], ['app'], artifactsFor)).toBeUndefined()
})

it('builds the candidate when a release pull request reaches main, and a tag only signs and publishes it', () => {
  expect(release.on.push).toEqual({ tags: ['v*'], branches: ['main'], paths: ['release-version'] })
  const verify = release.jobs['verify']!
  expect(verify.outputs).toMatchObject({
    candidate: '${{ steps.candidate.outputs.candidate }}',
    version: '${{ steps.version.outputs.version }}',
    channel: '${{ steps.version.outputs.channel }}',
    tag: '${{ steps.version.outputs.tag }}',
  })
  expect(release.jobs['build']!.if).toBe("${{ needs.verify.outputs.candidate == '' }}")
  for (const name of ['notarize', 'sign', 'publish', 'feed']) {
    const job = release.jobs[name]!
    expect({ name, tagOnly: job.if?.includes("startsWith(github.ref, 'refs/tags/')") }).toEqual({
      name,
      tagOnly: true,
    })
    expect({ name, needsVerify: job.needs?.includes('verify') }).toEqual({
      name,
      needsVerify: true,
    })
  }
  const download = release.jobs['notarize']!.steps.find((step) =>
    step.uses?.startsWith('actions/download-artifact'),
  )
  expect(download?.with?.['run-id']).toBe('${{ needs.verify.outputs.candidate || github.run_id }}')
  expect(readFileSync('.github/workflows/release.yml', 'utf8')).not.toContain('needs.build.outputs')
  // A tag must name release-version, for the App Store build too.
  for (const workflow of ['release.yml', 'app-store.yml'])
    expect({
      workflow,
      checked: readFileSync(`.github/workflows/${workflow}`, 'utf8').includes(
        'if [ "$TAG" != "$named" ]; then',
      ),
    }).toEqual({ workflow, checked: true })
})

it('looks for the candidate in the workflow it is asked about, the release workflow by default', () => {
  expect(candidateArgs(['abc', 'app'])).toEqual({
    workflow: 'release.yml',
    sha: 'abc',
    needed: ['app'],
  })
  expect(candidateArgs(['--workflow', 'app-store.yml', 'abc', 'archive'])).toEqual({
    workflow: 'app-store.yml',
    sha: 'abc',
    needed: ['archive'],
  })
  expect(() => candidateArgs(['--workflow', '../x', 'abc'])).toThrow('E_RELEASE_CANDIDATE_USAGE')
})

it('archives the App Store candidate when a release pull request reaches main, and a tag only exports it', () => {
  const store = parse(readFileSync('.github/workflows/app-store.yml', 'utf8')) as typeof release
  expect(store.on.push).toEqual({ tags: ['v*'], branches: ['main'], paths: ['release-version'] })
  expect(store.jobs['verify']!.outputs).toMatchObject({
    candidate: '${{ steps.candidate.outputs.candidate }}',
  })
  const find = store.jobs['verify']!.steps.find((step) => step.id === 'candidate')
  // A re-run of all jobs or a run by hand archives with a new build number, so an upload is not refused.
  expect(find?.if).toBe("github.event_name == 'push' && github.run_attempt == 1")
  expect(find?.run).toContain(
    'candidate.ts --workflow app-store.yml "$(git rev-parse HEAD)" archive',
  )
  expect(store.jobs['build']!.if).toBe(
    "${{ !cancelled() && !failure() && needs.verify.outputs.candidate == '' }}",
  )
  const download = store.jobs['export']!.steps.find((step) =>
    step.uses?.startsWith('actions/download-artifact'),
  )
  expect(download?.with?.['run-id']).toBe('${{ needs.verify.outputs.candidate || github.run_id }}')
})
