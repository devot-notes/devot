import { afterEach, expect, it, vi } from 'vitest'
import { ApprovalRequired } from '../../clipper/paired'

const api = vi.hoisted(() => ({
  notebooks: vi.fn<() => Promise<unknown>>(),
  save: vi.fn<() => Promise<unknown>>(),
}))

vi.mock('../../clipper/client', () => ({
  pairedSettings: (key: string) => ({ paired: true, port: 27485, token: key }),
  ApiClient: class {
    notebooks() {
      return api.notebooks()
    }
    save() {
      return api.save()
    }
  },
}))

afterEach(() => {
  api.notebooks.mockReset()
  api.save.mockReset()
  vi.unstubAllGlobals()
  vi.resetModules()
})

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop'

const sender = { id: EXTENSION_ID, url: `${ORIGIN}/popup.html` }

async function load(stored: Record<string, unknown>) {
  vi.resetModules()
  const messages: Array<
    (request: unknown, from: typeof sender, respond: (value: unknown) => void) => boolean | void
  > = []
  const connects: Array<(port: FakePort) => void> = []
  vi.stubGlobal('chrome', {
    i18n: { getMessage: (key: string) => key },
    runtime: {
      id: EXTENSION_ID,
      getURL: (path = '') => `${ORIGIN}/${path}`,
      onMessage: {
        addListener: (fn: (typeof messages)[number]) => {
          messages.push(fn)
        },
      },
      onConnect: {
        addListener: (fn: (typeof connects)[number]) => {
          connects.push(fn)
        },
      },
      onInstalled: { addListener: () => {} },
    },
    storage: { local: { get: async () => stored } },
  })
  await import('../../clipper/background')
  return { messages, connects }
}

interface FakePort {
  name: string
  sender: typeof sender
  postMessage: (value: unknown) => void
  onDisconnect: { addListener: () => void }
  onMessage: { addListener: (fn: (request: unknown) => void) => void }
}

function ask(
  listener: NonNullable<Awaited<ReturnType<typeof load>>['messages'][number]>,
  request: unknown,
) {
  return new Promise<unknown>((resolve) => {
    listener(request, sender, resolve)
  })
}

const note = { title: 'Page', markdown: 'Body', notebook: 'unfiled' }

async function save(connects: Array<(port: FakePort) => void>) {
  const posted: unknown[] = []
  let onMessage: (request: unknown) => void = () => {}
  const port: FakePort = {
    name: 'save',
    sender,
    postMessage: (value) => posted.push(value),
    onDisconnect: { addListener: () => {} },
    onMessage: {
      addListener: (fn) => {
        onMessage = fn
      },
    },
  }
  connects[0]!(port)
  onMessage({ note, images: false, source: 'https://example.org' })
  await vi.waitFor(() => expect(posted).toHaveLength(1))
  return posted
}

it.each(['E_HTTP_RATE_LIMITED', 'E_APP_QUITTING', 'E_HTTP_API_TIMEOUT', 'E_STORAGE_BUSY'])(
  'keeps %s while listing notebooks for a paired browser',
  async (error) => {
    api.notebooks.mockRejectedValue(new Error(error))
    const { messages } = await load({ pairedKey: 'ab'.repeat(32) })
    await expect(ask(messages[0]!, { kind: 'notebooks' })).resolves.toEqual({ error })
  },
)

it.each([
  new ApprovalRequired('E_CLIP_UNVERIFIED'),
  new Error('E_CLIP_UNVERIFIED'),
  new Error('E_HTTP_CLIP_REFUSED'),
  new Error('E_HTTP_ORIGIN_REFUSED'),
  new Error('E_HTTP_TOKEN_INVALID'),
])('asks a paired browser to reconnect when notebooks fail with %s', async (error) => {
  api.notebooks.mockRejectedValue(error)
  const { messages } = await load({ pairedKey: 'ab'.repeat(32) })
  await expect(ask(messages[0]!, { kind: 'notebooks' })).resolves.toEqual({
    error: 'E_CLIP_RECONNECT',
  })
})

it('says Devot is closed when a paired notebook list cannot connect', async () => {
  api.notebooks.mockRejectedValue(new Error('E_CLIP_CONNECTION'))
  const { messages } = await load({ pairedKey: 'ab'.repeat(32) })
  await expect(ask(messages[0]!, { kind: 'notebooks' })).resolves.toEqual({
    error: 'E_CLIP_OFFLINE',
  })
})

it('lists notebooks for a paired browser, with nowhere to file first', async () => {
  api.notebooks.mockResolvedValue([{ id: 'book', name: 'Inbox' }])
  const { messages } = await load({ pairedKey: 'ab'.repeat(32) })
  await expect(ask(messages[0]!, { kind: 'notebooks' })).resolves.toEqual({
    value: [
      { id: 'unfiled', name: 'unfiled' },
      { id: 'book', name: 'Inbox' },
    ],
  })
})

it.each(['E_HTTP_RATE_LIMITED', 'E_APP_QUITTING', 'E_HTTP_API_TIMEOUT', 'E_STORAGE_BUSY'])(
  'keeps %s when a paired save fails',
  async (error) => {
    api.save.mockRejectedValue(new Error(error))
    const { connects } = await load({ pairedKey: 'ab'.repeat(32) })
    expect(await save(connects)).toEqual([{ kind: 'failed', code: error }])
  },
)

it.each([
  new ApprovalRequired('E_CLIP_UNVERIFIED'),
  new Error('E_CLIP_UNVERIFIED'),
  new Error('E_HTTP_CLIP_REFUSED'),
  new Error('E_HTTP_ORIGIN_REFUSED'),
  new Error('E_HTTP_TOKEN_INVALID'),
])('asks to reconnect when a paired save fails with %s', async (error) => {
  api.save.mockRejectedValue(error)
  const { connects } = await load({ pairedKey: 'ab'.repeat(32) })
  expect(await save(connects)).toEqual([{ kind: 'failed', code: 'E_CLIP_RECONNECT' }])
})

it('says Devot is closed when a paired save cannot connect', async () => {
  api.save.mockRejectedValue(new Error('E_CLIP_CONNECTION'))
  const { connects } = await load({ pairedKey: 'ab'.repeat(32) })
  expect(await save(connects)).toEqual([{ kind: 'failed', code: 'E_CLIP_OFFLINE' }])
})

it('leaves a manual save error as Devot reported it', async () => {
  api.save.mockRejectedValue(new Error('E_HTTP_TOKEN_INVALID'))
  const { connects } = await load({ token: 'dvt_secret', port: 27484 })
  expect(await save(connects)).toEqual([{ kind: 'failed', code: 'E_HTTP_TOKEN_INVALID' }])
})
