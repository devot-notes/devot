// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderHook, settle, unmountAll } from '../../../tests/support/render-hook'
import { connectCore, type Core } from './coreConnect'
import { prepareCoreWorker, startCore, stopCore } from './core-client'
import { useCoreSession, useCoreStart } from './coreSession'

vi.hoisted(() => vi.stubGlobal('DEVOT_UI_TEST', false))
vi.mock('./coreConnect', () => ({
  connectCore: vi.fn<typeof connectCore>(async () => ({}) as Core),
}))

class Script extends EventTarget {
  terminate = vi.fn<() => void>()
  postMessage = vi.fn<() => void>()
  constructor() {
    super()
    scripts.push(this)
  }
}
const scripts: Script[] = []

beforeEach(() => {
  scripts.length = 0
  vi.mocked(connectCore).mockClear()
  vi.stubGlobal('DEVOT_UI_TEST', false)
  vi.stubGlobal('Worker', Script)
})

afterEach(() => {
  unmountAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('prepares one script while the main window loads, with no storage or core initialization', async () => {
  vi.useFakeTimers()
  prepareCoreWorker()
  prepareCoreWorker()
  expect(scripts).toHaveLength(1)
  expect(connectCore).not.toHaveBeenCalled()
  expect(scripts[0]?.postMessage).not.toHaveBeenCalled()
  const core = await startCore(() => {})
  expect(scripts).toHaveLength(1)
  expect(vi.mocked(connectCore).mock.calls[0]?.[0]).toBe(scripts[0])
  scripts[0]!.dispatchEvent(new Event('error'))
  vi.advanceTimersByTime(60_000)
  expect(scripts[0]?.terminate).not.toHaveBeenCalled()
  stopCore(core)
  expect(scripts[0]?.terminate).toHaveBeenCalledOnce()
  await startCore(() => {})
  expect(scripts).toHaveLength(2)
})

it.each(['error', 'messageerror', 'timeout'])(
  'replaces a prepared worker on %s before adoption',
  async (cause) => {
    vi.useFakeTimers()
    prepareCoreWorker()
    if (cause === 'timeout') vi.advanceTimersByTime(60_000)
    else scripts[0]!.dispatchEvent(new Event(cause))
    expect(scripts[0]?.terminate).toHaveBeenCalledOnce()
    await startCore(() => {})
    expect(scripts).toHaveLength(2)
    expect(vi.mocked(connectCore).mock.calls[0]?.[0]).toBe(scripts[1])
  },
)

it('leaves constructor failures to normal startup and allows retry', async () => {
  vi.stubGlobal('Worker', function blockedWorker() {
    throw new Error('Worker blocked')
  })
  expect(() => prepareCoreWorker()).not.toThrow()
  await expect(startCore(() => {})).rejects.toThrow('Worker blocked')
  vi.stubGlobal('Worker', Script)
  await startCore(() => {})
  expect(scripts).toHaveLength(1)
})

function startSession() {
  const refresh = vi.fn<Parameters<typeof useCoreStart>[1]['refresh']>(async () => ({
    notes: [{ bookId: null }],
    trash: [],
    books: [],
  }))
  const options: Parameters<typeof useCoreStart>[1] = {
    primary: true,
    lists: { wrote: () => {} },
    relay: { link: { send: () => {}, listen: async () => () => {} } },
    refresh,
    nextSheet: () => {},
    onSaveProblems: () => {},
    showWrites: () => {},
    authorshipChanged: () => {},
    takeIn: () => {},
    setListsLoaded: () => {},
  }
  const hook = renderHook(
    () => {
      const session = useCoreSession()
      useCoreStart(session, options)
      return session
    },
    { props: undefined, strict: true },
  )
  return { hook, refresh }
}

it('initializes and reads lists once across an effect replay', async () => {
  const { hook, refresh } = startSession()
  await settle()
  expect(hook.current?.core).toBeDefined()
  expect(scripts).toHaveLength(1)
  expect(connectCore).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledOnce()
})

it('does not start a library when the first render is already gone', async () => {
  const { hook, refresh } = startSession()
  hook.unmount()
  await settle()
  expect(scripts).toHaveLength(0)
  expect(connectCore).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
})

it('terminates a script whose initialization finishes after the window leaves', async () => {
  let ready: ((core: Core) => void) | undefined
  vi.mocked(connectCore).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        ready = resolve
      }),
  )
  const { hook, refresh } = startSession()
  await settle()
  expect(scripts).toHaveLength(1)
  hook.unmount()
  ready?.({} as Core)
  await settle()
  expect(scripts[0]?.terminate).toHaveBeenCalledOnce()
  expect(refresh).not.toHaveBeenCalled()
})

it('supplies each worker with a live reader for its window’s own localized starters', async () => {
  const { setLocale, currentLocale } = await import('./i18n')
  const { starterTemplates } = await import('./starterTemplates')
  const locale = currentLocale()
  const start = async (lean: boolean) => {
    await startCore(() => {}, undefined, undefined, { lean })
    const init = vi.fn<Core['init']>().mockResolvedValue(undefined)
    await vi
      .mocked(connectCore)
      .mock.calls.at(-1)![1]
      .start({ init } as unknown as Core)
    const read = init.mock.calls[0]![3]
    expect(read).toBeTypeOf('function')
    return read!
  }
  try {
    await setLocale('en')
    const main = await start(false)
    const lean = await start(true)
    expect(lean).not.toBe(main)
    const english = await main()
    expect(english).toEqual(starterTemplates())
    await setLocale('zh-hans')
    expect(await lean()).toEqual(starterTemplates())
    expect(await main()).not.toEqual(english)
  } finally {
    await setLocale(locale)
  }
})
