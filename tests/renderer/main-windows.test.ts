import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClock, createIdGenerator, createNoteService } from '../../src/core'
import { coalesced, listsLink, reportingWrites } from '../../src/renderer/src/mainWindows'
import { fromWire, toWire } from '../../src/renderer/src/storage/wire'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const own = vi.hoisted(() => ({
  listen: vi.fn<(event: string, handler: () => void) => Promise<() => void>>(() =>
    Promise.resolve(() => {}),
  ),
}))
const tauri = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string) => Promise<void>>(() => Promise.resolve()),
}))
vi.mock('@tauri-apps/api/webviewWindow', () => ({ getCurrentWebviewWindow: () => own }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))

const storage = () => tempSqliteAdapter('devot-mains-')

describe('coalesced', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('runs once, a while after the first call of a burst', () => {
    const run = vi.fn<() => void>()
    const call = coalesced(run, 250)
    call()
    vi.advanceTimersByTime(100)
    call()
    call()
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(150)
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('runs again for the next burst', () => {
    const run = vi.fn<() => void>()
    const call = coalesced(run, 250)
    call()
    vi.advanceTimersByTime(250)
    call()
    vi.advanceTimersByTime(250)
    expect(run).toHaveBeenCalledTimes(2)
  })
})

describe('reportingWrites', () => {
  it('reports what the lists show: notes, notebooks, tags and their links, once written', async () => {
    const wrote = vi.fn<() => void>()
    const adapter = storage()
    const clock = createClock('mac1')
    const newId = createIdGenerator()
    const notes = createNoteService({
      storage: fromWire(reportingWrites(toWire(adapter), wrote)),
      clock,
      newId,
      saveDelayMs: 5,
    })
    expect(wrote).not.toHaveBeenCalled()
    const id = await notes.create('A')
    await notes.flush()
    expect(wrote).toHaveBeenCalled()
    const afterCreate = wrote.mock.calls.length
    await notes.list()
    await notes.read(id)
    expect(wrote).toHaveBeenCalledTimes(afterCreate)
    await notes.setStatus(id, 'active')
    await notes.flush()
    expect(wrote.mock.calls.length).toBeGreaterThan(afterCreate)
  })

  it('notifies other windows once for a committed bulk purge and only for a new welcome seed', async () => {
    const wrote = vi.fn<() => void>()
    const wire = toWire(storage())
    let seeded = false
    const observed = reportingWrites(
      {
        ...wire,
        seedWelcome: async () => {
          if (seeded) return false
          seeded = true
          return true
        },
      },
      wrote,
    )
    const seed = {} as Parameters<typeof wire.seedWelcome>[0]
    await observed.seedWelcome(seed)
    await observed.seedWelcome(seed)
    expect(wrote).toHaveBeenCalledTimes(1)
    await observed.purgeNotes(['missing'], 3, '0000000000000003-0000-batch')
    expect(wrote).toHaveBeenCalledTimes(2)
  })

  it('does not report a write that failed', async () => {
    const wrote = vi.fn<() => void>()
    const adapter = storage()
    const wire = toWire(adapter)
    const failing = reportingWrites(
      {
        ...wire,
        putBook: () => Promise.reject(new Error('E_TEST')),
      },
      wrote,
    )
    await expect(
      failing.putBook({ id: 'b', name: 'B' } as unknown as Parameters<typeof wire.putBook>[0]),
    ).rejects.toThrow('E_TEST')
    expect(wrote).not.toHaveBeenCalled()
  })
})

describe('listsLink in the tests’ build', () => {
  beforeEach(() => vi.stubGlobal('DEVOT_UI_TEST', true))
  afterEach(() => vi.unstubAllGlobals())

  it('tells every main window but the sender', async () => {
    const first = listsLink('main')
    const second = listsLink('main-2')
    const heardFirst = vi.fn<() => void>()
    const heardSecond = vi.fn<() => void>()
    const stopFirst = await first.listen(heardFirst)
    const stopSecond = await second.listen(heardSecond)
    first.send()
    await vi.waitFor(() => expect(heardSecond).toHaveBeenCalledTimes(1))
    expect(heardFirst).not.toHaveBeenCalled()
    stopFirst()
    stopSecond()
  })
})

describe('listsLink in the app build', () => {
  beforeEach(() => vi.stubGlobal('DEVOT_UI_TEST', false))
  afterEach(() => vi.unstubAllGlobals())

  it('tells Rust once through main_windows_changed', () => {
    listsLink('main').send()
    expect(tauri.invoke).toHaveBeenCalledWith('main_windows_changed', undefined, undefined)
  })

  it('hears the others on its own window, under the event name Rust sends', async () => {
    const stop = vi.fn<() => void>()
    own.listen.mockResolvedValueOnce(stop)
    const handler = vi.fn<() => void>()
    const unlisten = await listsLink('main').listen(handler)
    const rust = readFileSync('src-tauri/src/main_windows.rs', 'utf8')
    const sent = /LISTS_EVENT: &str = "([^"]+)"/.exec(rust)?.[1]
    expect(sent).toBe('devot://lists-changed')
    expect(own.listen).toHaveBeenCalledWith(sent, handler)
    unlisten()
    expect(stop).toHaveBeenCalledOnce()
  })
})

it('notifies history alone after successful revision writes and compaction', async () => {
  const wrote = vi.fn<() => void>()
  const history = vi.fn<(notes?: readonly string[]) => void>()
  const wire = toWire(storage())
  const observed = reportingWrites(
    {
      ...wire,
      putRevision: async () => {},
      compactRevisions: async () => {},
      deleteRevisions: async () => {
        throw new Error('E_TEST')
      },
    },
    wrote,
    history,
  )
  await observed.putRevision({ noteId: 'n' } as Parameters<typeof wire.putRevision>[0])
  await expect(observed.deleteRevisions('n', ['r'])).rejects.toThrow('E_TEST')
  await observed.compactRevisions([], 123)
  await observed.compactRevisions(['r'], null)
  expect(history.mock.calls).toEqual([[['n']], []])
  expect(wrote).not.toHaveBeenCalled()
})
