import { afterEach, describe, expect, it, vi } from 'vitest'
import { textStore } from '../textStore'
import { outlineHeadings, sameHeadings, type OutlineHeading } from './headings'
import { taskOutline } from './taskOutline'
import { watchOutline, type OutlineReply } from './watchOutline'

class Background {
  postMessage = vi.fn<(text: string) => void>()
  terminate = vi.fn<() => void>()
  onmessage?: (event: { data: OutlineReply }) => void
  reply(rows: OutlineHeading[] | null) {
    this.onmessage!({ data: { rows, hasTasks: !!rows?.some((item) => item.task) } })
  }
  onerror?: () => void
  constructor() {
    workers.push(this)
  }
}
const workers: Background[] = []
const large = '# First\n' + 'notes\n'.repeat(24000) + '# Last'
const watcher = (initial: string) => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', Background)
  const store = textStore(initial, (notify) => notify())
  const show = vi.fn<(headings: readonly OutlineHeading[]) => void>()
  const reader = watchOutline(store, show)
  const change = (markdown: string) => store.changed(() => markdown)
  return { reader, show, change }
}
afterEach(() => {
  workers.length = 0
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('live outline scans', () => {
  it('keeps short notes immediate and skips tree updates for unchanged sections', () => {
    const { show, change, reader } = watcher('# Title\nA')
    expect(show).toHaveBeenCalledExactlyOnceWith(outlineHeadings('# Title\nA'))
    change('# Title\nB')
    expect(show).toHaveBeenCalledTimes(1)
    change('# Title\n## Part')
    expect(show).toHaveBeenCalledTimes(2)
    expect(workers).toHaveLength(0)
    reader.close()
  })

  it('coalesces long-note input, scanning one snapshot at a time and dropping old results', () => {
    const { show, change, reader } = watcher(large)
    const worker = workers[0]!
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith(large)
    expect(show).not.toHaveBeenCalled()
    for (let i = 0; i < 30; i++) change(large + '\n' + i)
    const latest = large + '\n29'
    vi.runAllTimers()
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    worker.reply(outlineHeadings(large))
    expect(show).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    expect(worker.postMessage).toHaveBeenLastCalledWith(latest)
    // Same outline as its discarded predecessor: the worker sends only a marker.
    worker.reply(null)
    expect(show).toHaveBeenCalledExactlyOnceWith(outlineHeadings(latest))
    change(latest + ' updated')
    change(latest + ' updated again')
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    vi.runAllTimers()
    expect(worker.postMessage).toHaveBeenCalledTimes(3)
    worker.reply(null)
    expect(show).toHaveBeenCalledTimes(1)
    reader.close()
  })

  it('uses a fresh heading line for a click while a scan is pending and ignores deleted headings', () => {
    const { reader, change } = watcher(large)
    const worker = workers[0]!
    const go = vi.fn<(line: number) => void>()
    worker.reply(outlineHeadings(large))
    change('\n' + large)
    reader.jump(24002, go)
    expect(go).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenLastCalledWith('\n' + large)
    worker.reply(outlineHeadings('\n' + large))
    expect(go).toHaveBeenCalledExactlyOnceWith(24003)
    const deleted = large.replace('# Last', 'Body')
    change(deleted)
    reader.jump(24003, go)
    worker.reply(outlineHeadings(deleted))
    expect(go).toHaveBeenCalledTimes(1)
    reader.close()
  })

  it('terminates and ignores late work when the inspector hides', () => {
    const { reader, show, change } = watcher(large)
    const worker = workers[0]!
    change(large + '\n## More')
    const late = worker.onmessage!
    reader.close()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    late({ data: { rows: [], hasTasks: false } })
    change('# Closed')
    vi.runAllTimers()
    expect(show).not.toHaveBeenCalled()
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
  })

  it('recovers after a worker error and continues using the latest note locally', () => {
    const { reader, show, change } = watcher(large)
    const worker = workers[0]!
    change('# New\n' + large)
    worker.onerror!()
    expect(show).toHaveBeenCalledExactlyOnceWith(outlineHeadings('# New\n' + large))
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    change(large)
    vi.runAllTimers()
    expect(workers).toHaveLength(1)
    expect(show).toHaveBeenLastCalledWith(outlineHeadings(large))
    reader.close()
  })

  it('releases worker memory when a long note is replaced with a small one', () => {
    const { reader, show, change } = watcher(large)
    const worker = workers[0]!
    worker.reply(outlineHeadings(large))
    change('# Short')
    vi.runAllTimers()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(show).toHaveBeenLastCalledWith(outlineHeadings('# Short'))
    reader.close()
  })

  it('responds from the actual worker entry with headings or an unchanged marker', async () => {
    const listen =
      vi.fn<
        (name: string, run: (event: MessageEvent<string | { tasks: string }>) => void) => void
      >()
    const post = vi.fn<(message: OutlineReply) => void>()
    vi.stubGlobal('self', { addEventListener: listen, postMessage: post })
    await import('./outline.worker')
    const send = (data: string | { tasks: string }) =>
      listen.mock.calls[0]![1](new MessageEvent('message', { data }))
    send(large)
    expect(post).toHaveBeenCalledExactlyOnceWith({ rows: outlineHeadings(large), hasTasks: false })
    send(large + '\nmore')
    expect(post).toHaveBeenLastCalledWith({ rows: null, hasTasks: false })
    send(large + '\n- [ ] Call')
    expect(post).toHaveBeenLastCalledWith({ rows: null, hasTasks: true })
    send('\n' + large)
    expect(post).toHaveBeenLastCalledWith({ rows: outlineHeadings('\n' + large), hasTasks: false })
    const tasks = large + '\n- [ ] Call'
    send({ tasks })
    expect(post).toHaveBeenLastCalledWith({ rows: taskOutline(tasks), hasTasks: true })
  })

  it('drops a deferred jump if typing resumes before the target is resolved', () => {
    const { reader, change } = watcher(large)
    const worker = workers[0]!
    const go = vi.fn<(line: number) => void>()
    worker.reply(outlineHeadings(large))
    change('\n' + large)
    reader.jump(24002, go)
    change('\n\n' + large)
    worker.reply(outlineHeadings('\n' + large))
    vi.runAllTimers()
    worker.reply(outlineHeadings('\n\n' + large))
    expect(go).not.toHaveBeenCalled()
    reader.close()
  })

  it('moves medium-size notes with possible indented tasks off the typing path', () => {
    const source = '# Notes\n- top\n    - [ ] child\n' + 'text\n'.repeat(4000)
    const { reader, change } = watcher(source)
    expect(workers).toHaveLength(1)
    const worker = workers[0]!
    worker.reply(outlineHeadings(source))
    change(source + 'more')
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    vi.runAllTimers()
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    reader.close()
  })

  it('falls back to local scanning if worker creation is unavailable', () => {
    vi.stubGlobal('Worker', function Unavailable() {
      throw new Error('E_UNAVAILABLE')
    })
    const show = vi.fn<(headings: readonly OutlineHeading[]) => void>()
    const reader = watchOutline(textStore(large), show)
    expect(show).toHaveBeenCalledExactlyOnceWith(outlineHeadings(large))
    reader.close()
  })

  it('sends the task scope to the worker and does not guess between duplicate targets', () => {
    vi.stubGlobal('Worker', Background)
    const original = large + '\n- [ ] Call\n- [ ] Call'
    const latest = large + '\n- [ ] Call'
    const store = textStore(original, (notify) => notify())
    const show = vi.fn<(headings: readonly OutlineHeading[]) => void>()
    const go = vi.fn<(line: number) => void>()
    const reader = watchOutline(store, show, { tasks: true })
    const worker = workers[0]!
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ tasks: original })
    worker.reply(taskOutline(original))
    store.changed(() => latest)
    reader.jump(24003, go)
    worker.reply(taskOutline(latest))
    expect(go).not.toHaveBeenCalled()
    reader.jump(24003, go)
    expect(go).toHaveBeenCalledExactlyOnceWith(24003)
    reader.close()
  })

  it('compares levels, duplicate ordinals and source lines, not the body', () => {
    const before = outlineHeadings('# A\nFirst\n## A')
    expect(sameHeadings(before, outlineHeadings('# A\nSecond\n## A'))).toBe(true)
    for (const changed of ['# A\n\n\n## A', '# A\n\n## B', '# A\n\n# A', '# A'])
      expect(sameHeadings(before, outlineHeadings(changed))).toBe(false)
  })
})
