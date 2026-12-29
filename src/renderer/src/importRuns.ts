import { trackedRuns } from './lazyStart'

type Stopped = () => boolean | Promise<boolean>
type Owner = 'quit' | 'restore'
interface Job {
  stopping: boolean
  pause?: ReturnType<typeof held>
}

/** Folder and converted imports may overlap. Each must finish its current file before we save. */
export function importRuns() {
  const runs = trackedRuns()
  let draining: Promise<void> | undefined
  const jobs = new Set<Job>()
  const owners = new Set<Owner>()
  const resume = (owner: Owner = 'quit') => {
    owners.delete(owner)
    if (owners.size) return
    for (const job of jobs) {
      job.pause?.reached()
      job.pause?.release()
      delete job.pause
    }
  }
  return {
    run<T>(task: (stopped: Stopped) => Promise<T>): Promise<T> {
      if (draining) return Promise.reject(new Error('E_STORAGE_BUSY'))
      const job: Job = { stopping: false }
      if (owners.size) job.pause = held()
      jobs.add(job)
      const stopped = async () => {
        while (job.pause) {
          job.pause.reached()
          await job.pause.released
        }
        return job.stopping
      }
      return runs.run(async () => {
        try {
          return await task(stopped)
        } finally {
          job.pause?.reached()
          jobs.delete(job)
        }
      })
    },
    async hold(owner: Owner = 'quit'): Promise<void> {
      owners.add(owner)
      await Promise.all(
        Array.from(jobs, (job) => {
          job.pause ??= held()
          return job.pause.waiting
        }),
      )
    },
    resume,
    stop(): Promise<void> {
      if (draining) return draining
      for (const job of jobs) job.stopping = true
      resume()
      draining = runs.settled().finally(() => {
        draining = undefined
      })
      return draining
    },
  }
}

function held() {
  let release = () => {}
  let reached = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const waiting = new Promise<void>((resolve) => (reached = resolve))
  return { released, release, waiting, reached }
}
