// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { CheckResult } from '../../clipper/setup'
import { sha256Hex } from '../../src/core/sha256'
import { peer } from './peer'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'

async function open(
  options: {
    granted?: boolean
    request?: () => Promise<boolean>
    writeText?: (text: string) => Promise<void>
    check?: { value?: CheckResult; error?: string }
    stored?: Record<string, unknown>
  } = {},
) {
  vi.resetModules()
  const html = readFileSync(join(__dirname, '../../clipper/options.html'), 'utf8')
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<script/)![1]!
  const stored: Record<string, unknown> = { ...options.stored }
  const sendMessage = vi.fn<(request: unknown) => Promise<unknown>>(
    async () => options.check ?? { error: 'E_CLIP_CONNECTION' },
  )
  const update = vi.fn<(change: { url: string }) => Promise<void>>(async () => {})
  const fetch = vi.fn<typeof globalThis.fetch>(
    peer(
      () => update.mock.calls.at(-1)?.[0].url.split('/')[3] ?? '',
      () => ({ notebooks: [] }),
    ),
  )
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('navigator', {
    clipboard: { writeText: options.writeText ?? (async () => {}) },
  })
  vi.stubGlobal('chrome', {
    tabs: { update },
    i18n: { getMessage: (key: string) => key, getUILanguage: () => 'en' },
    storage: {
      local: {
        get: async () => stored,
        set: async (values: Record<string, unknown>) => Object.assign(stored, values),
      },
    },
    permissions: {
      contains: async () => options.granted ?? false,
      request: options.request ?? (async () => true),
    },
    runtime: { getURL: () => `${ORIGIN}/`, sendMessage },
  })
  await import('../../clipper/options')
  return { stored, sendMessage, update, fetch }
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!

it.each([true, false])(
  'asks for image downloads from the options tab (granted: %s)',
  async (granted) => {
    const request = vi.fn<() => Promise<boolean>>(async () => granted)
    await open({ request })
    await vi.waitFor(() => expect($('#images').hidden).toBe(false))
    $('#images').click()
    await vi.waitFor(() =>
      expect($('#images-state').textContent).toBe(granted ? 'imagesEnabled' : 'imagesRemote'),
    )
    expect(request).toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*'],
    })
    expect($('#images').hidden).toBe(granted)
  },
)

it('starts pairing on install but does not launch Devot again on reload', async () => {
  location.hash = '#connect'
  const { update } = await open()
  await vi.waitFor(() => expect($('#pair-state').textContent).toBe('connected'))
  expect(update).toHaveBeenCalledTimes(1)
  expect(location.hash).toBe('')
  const reopened = await open()
  await vi.waitFor(() => expect($<HTMLButtonElement>('#connect').disabled).toBe(false))
  expect(reopened.update).not.toHaveBeenCalled()
})

it('pairs with one confirmation, sending only a digest and this origin in the link', async () => {
  const { stored, update, fetch } = await open()
  await vi.waitFor(() => expect($<HTMLButtonElement>('#connect').disabled).toBe(false))
  expect($<HTMLDetailsElement>('#manual').open).toBe(false)
  $('#connect').click()
  await vi.waitFor(() => expect($('#pair-state').textContent).toBe('connected'))
  const key = String(stored['pairedKey'])
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  const digest = sha256Hex(key)
  expect(update).toHaveBeenCalledWith({ url: `devot://clipper/${digest}/${ORIGIN}` })
  expect(fetch).toHaveBeenCalledWith(
    'http://127.0.0.1:27485/v1/clip/prove',
    expect.objectContaining({ method: 'POST', redirect: 'error' }),
  )
  const prove = fetch.mock.calls.find(([url]) => String(url).endsWith('/prove'))
  expect(new Headers(prove?.[1]?.headers).get('X-Devot-Clip-Hint')).toBe(
    sha256Hex(`devot-clip-hint:${digest}`).slice(0, 16),
  )
  expect($<HTMLInputElement>('#token').value).toBe('')
})

it.each([401, 403])(
  'keeps the confirmation instructions while Devot has not approved the browser (%s)',
  async (status) => {
    const { fetch, stored } = await open()
    fetch.mockResolvedValue(new Response(null, { status }))
    $('#connect').click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: 2500 })
    expect($('#pair-state').textContent).toBe('pairWaiting')
    expect(stored).toEqual({})
    expect(
      fetch.mock.calls.every(([url, options]) => String(url).endsWith('/prove') && !options?.body),
    ).toBe(true)
    $('#cancel-pair').click()
  },
)

it('keeps waiting when reconnecting until Devot confirms the new key', async () => {
  const { fetch, update } = await open({ stored: { pairedKey: 'ab'.repeat(32) } })
  await vi.waitFor(() => expect($<HTMLButtonElement>('#connect').disabled).toBe(false))
  const before = fetch.mock.calls.length
  fetch.mockResolvedValue(new Response(null, { status: 401 }))
  $('#connect').click()
  await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(before + 2), {
    timeout: 2500,
  })
  const prove = fetch.mock.calls.slice(before).find(([url]) => String(url).endsWith('/prove'))
  const digest = update.mock.calls.at(-1)?.[0].url.split('/')[3]
  expect(new Headers(prove?.[1]?.headers).get('X-Devot-Clip-Hint')).toBe(
    sha256Hex(`devot-clip-hint:${digest}`).slice(0, 16),
  )
  expect($('#pair-state').textContent).toBe('pairWaiting')
  $('#cancel-pair').click()
})

it('warns instead of trusting a listener that only returns successful JSON', async () => {
  const { fetch, stored } = await open()
  fetch.mockResolvedValue(Response.json({ notebooks: [] }))
  await vi.waitFor(() => expect($<HTMLButtonElement>('#connect').disabled).toBe(false))
  $('#connect').click()
  await vi.waitFor(() => expect($('#pair-state').textContent).toBe('E_CLIP_UNVERIFIED'))
  expect(stored).toEqual({})
  expect(fetch).toHaveBeenCalledTimes(1)
  $('#cancel-pair').click()
})

it('reopens the same approval link until the user cancels', async () => {
  const { fetch, update } = await open()
  fetch.mockRejectedValue(new Error('offline'))
  $('#connect').click()
  await vi.waitFor(() => expect($('#cancel-pair').hidden).toBe(false))
  const code = $('#pair-code').textContent
  $('#connect').click()
  expect(update).toHaveBeenCalledTimes(2)
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
  expect($('#pair-code').textContent).toBe(code)
  expect(fetch).toHaveBeenCalledTimes(1)
  $('#cancel-pair').click()
  $('#connect').click()
  expect(update.mock.calls[2]).not.toEqual(update.mock.calls[0])
  $('#cancel-pair').click()
})

it('leaves a manual setup alone while waiting for approval and lets the user cancel', async () => {
  const { stored, fetch } = await open({ stored: { token: 'existing', port: 40000 } })
  fetch.mockRejectedValue(new Error('offline'))
  $('#connect').click()
  await vi.waitFor(() => expect($('#cancel-pair').hidden).toBe(false))
  expect($('#pair-code').textContent).toMatch(/^[A-F0-9]{8}$/)
  $('#cancel-pair').click()
  expect(stored).toEqual({ token: 'existing', port: 40000 })
  expect($('#pair-state').textContent).toBe('pairIntro')
})

it('shows image downloads as on when already allowed', async () => {
  await open({ granted: true })
  await vi.waitFor(() => expect($('#images-state').textContent).toBe('imagesEnabled'))
  expect($('#images').hidden).toBe(true)
})

it.each([true, false])('shows and copies its own origin (copy succeeds: %s)', async (succeeds) => {
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {
    if (!succeeds) throw new Error('refused')
  })
  await open({ writeText })
  expect($<HTMLInputElement>('#origin').value).toBe(ORIGIN)
  expect($<HTMLInputElement>('#origin').readOnly).toBe(true)
  $('#copy-origin').click()
  await vi.waitFor(() =>
    expect($('#status').textContent).toBe(succeeds ? 'originCopied' : 'E_CLIP_COPY'),
  )
  expect($('#copy-origin').textContent).toBe(succeeds ? 'copied' : 'copyOrigin')
  expect(writeText).toHaveBeenCalledWith(ORIGIN)
})

it('reveals the token on request', async () => {
  await open({ stored: { token: 'dvt_secret' } })
  await vi.waitFor(() => expect($<HTMLInputElement>('#token').value).toBe('dvt_secret'))
  expect($<HTMLInputElement>('#token').type).toBe('password')
  $('#reveal').click()
  expect($<HTMLInputElement>('#token').type).toBe('text')
  expect($('#reveal').textContent).toBe('hideToken')
})

it('saves the settings, then lists each check up to the one that failed with its fix', async () => {
  const { stored, sendMessage } = await open({
    check: {
      value: {
        passed: ['connection'],
        failed: { check: 'origin', code: 'E_HTTP_ORIGIN_REFUSED' },
        notebooks: 0,
      },
    },
  })
  await vi.waitFor(() => expect($<HTMLButtonElement>('#save').disabled).toBe(false))
  expect($<HTMLInputElement>('#port').value).toBe('27484')
  $<HTMLInputElement>('#token').value = ' dvt_secret '
  $<HTMLFormElement>('#settings').requestSubmit()
  await vi.waitFor(() => expect($('#checks').hidden).toBe(false))
  expect(stored).toEqual({ port: 27484, token: 'dvt_secret' })
  expect(sendMessage).toHaveBeenCalledWith({ kind: 'check' })
  const items = [...document.querySelectorAll<HTMLLIElement>('#checks li')]
  expect(items.map((item) => item.dataset['state'])).toEqual([
    'passed',
    'failed',
    'waiting',
    'waiting',
    'waiting',
  ])
  expect(items[1]!.textContent).toBe('checkOriginE_HTTP_ORIGIN_REFUSED')
  expect($('#status').textContent).toBe('E_HTTP_ORIGIN_REFUSED')
})

it('checks manual settings even if a different tab paired after opening', async () => {
  const { stored, sendMessage, fetch } = await open()
  await vi.waitFor(() => expect($<HTMLButtonElement>('#save').disabled).toBe(false))
  stored['pairedKey'] = 'a'.repeat(64)
  fetch.mockResolvedValueOnce(Response.json({ notebooks: [{ id: '1' }] }))
  fetch.mockResolvedValueOnce(Response.json({ error: 'E_HTTP_BODY_INVALID' }, { status: 400 }))
  $<HTMLInputElement>('#token').value = 'manual'
  $<HTMLFormElement>('#settings').requestSubmit()
  await vi.waitFor(() => expect(stored['pairedKey']).toBeNull())
  expect(stored['token']).toBe('manual')
  expect(sendMessage).not.toHaveBeenCalled()
})

it('keeps a working pairing when manual verification fails', async () => {
  const { stored, fetch } = await open({ stored: { pairedKey: 'a'.repeat(64) } })
  await vi.waitFor(() => expect($<HTMLButtonElement>('#save').disabled).toBe(false))
  fetch.mockRejectedValue(new Error('offline'))
  $<HTMLInputElement>('#token').value = 'invalid'
  $<HTMLFormElement>('#settings').requestSubmit()
  await vi.waitFor(() => expect($('#status').textContent).toBe('E_CLIP_CONNECTION'))
  expect(stored).toEqual({ pairedKey: 'a'.repeat(64) })
})

it('says all is set when every check passes', async () => {
  await open({
    stored: { token: 'dvt_secret', port: 27484 },
    check: {
      value: {
        passed: ['connection', 'origin', 'token', 'write', 'notebooks'],
        notebooks: 3,
      },
    },
  })
  await vi.waitFor(() => expect($<HTMLButtonElement>('#save').disabled).toBe(false))
  $<HTMLFormElement>('#settings').requestSubmit()
  await vi.waitFor(() => expect($('#checks .connected').textContent).toBe('connected'))
  expect($('#checks li:nth-child(5)').textContent).toBe('checkNotebooksCount')
})

it('flags a missing token without asking Devot', async () => {
  const { sendMessage } = await open()
  await vi.waitFor(() => expect($<HTMLButtonElement>('#save').disabled).toBe(false))
  $<HTMLFormElement>('#settings').requestSubmit()
  await vi.waitFor(() => expect($('#status').textContent).toBe('E_CLIP_SETTINGS'))
  expect(sendMessage).not.toHaveBeenCalled()
})
