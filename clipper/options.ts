import type { Request } from './background'
import { toHex } from '../src/core/hex'
import { sha256Hex } from '../src/core/sha256'
import { sleep } from '../src/core/sleep'
import { ApiClient, pairedSettings } from './client'
import { ApprovalRequired } from './paired'
import { check as checkManual, type Check, type CheckResult } from './setup'
import { field, localize, message, show } from './ui'
import { extension as chrome } from './platform'

const IMAGE_ORIGINS = ['http://*/*', 'https://*/*']
const CHECKS: [Check, string][] = [
  ['connection', 'checkConnection'],
  ['origin', 'checkOrigin'],
  ['token', 'checkToken'],
  ['write', 'checkWrite'],
  ['notebooks', 'checkNotebooks'],
]
const ICONS = {
  passed: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  failed: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  waiting: '<circle cx="12" cy="12" r="10"/>',
}

localize()
const port = field<HTMLInputElement>('port')
const token = field<HTMLInputElement>('token')
const reveal = field<HTMLButtonElement>('reveal')
const save = field<HTMLButtonElement>('save')
const images = field<HTMLButtonElement>('images')
const copy = field<HTMLButtonElement>('copy-origin')
const checks = field<HTMLUListElement>('checks')
const origin = chrome.runtime.getURL('').replace(/\/$/, '')
field<HTMLInputElement>('origin').value = origin

const connect = field<HTMLButtonElement>('connect')
const cancel = field<HTMLButtonElement>('cancel-pair')
const pairCode = field('pair-code')
const manual = field<HTMLDetailsElement>('manual')
let attempt = 0
let paired = false

function display(state: string, code?: string) {
  if (!code) connect.onclick = () => void pair()
  field('pair-state').textContent = message(state)
  pairCode.textContent = code ?? ''
  show(pairCode, !!code)
  show(cancel, !!code)
  connect.textContent = message(code ? 'openAgain' : paired ? 'reconnect' : 'openNote')
  connect.classList.toggle('primary', !paired || !!code)
  save.disabled = !!code
}

async function pair() {
  const current = ++attempt
  const key = toHex(crypto.getRandomValues(new Uint8Array(32)))
  const digest = sha256Hex(key)
  const url = `devot://clipper/${digest}/${origin}`
  manual.open = false
  display('pairWaiting', digest.slice(0, 8).toUpperCase())
  const api = new ApiClient(pairedSettings(key), origin)
  const launch = () => void chrome.tabs.update({ url }).catch(() => {})
  connect.onclick = launch
  launch()
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (current !== attempt) return
    try {
      await api.notebooks()
    } catch (error) {
      if (current !== attempt) return
      if (
        error instanceof Error &&
        !(error instanceof ApprovalRequired) &&
        error.message === 'E_CLIP_UNVERIFIED'
      )
        display('E_CLIP_UNVERIFIED', digest.slice(0, 8).toUpperCase())
      await sleep(1000)
      continue
    }
    if (current !== attempt) return
    connect.disabled = true
    cancel.disabled = true
    try {
      await chrome.storage.local.set({ pairedKey: key, token: '' })
      token.value = ''
      paired = true
      show(checks, false)
      display('connected')
    } catch {
      display('pairFailed')
    } finally {
      connect.disabled = false
      cancel.disabled = false
    }
    return
  }
  if (current === attempt) display('pairFailed')
}

connect.onclick = () => void pair()
cancel.addEventListener('click', () => {
  attempt++
  display('pairIntro')
})

function announce(text: string): void {
  field('status').textContent = text
}

reveal.addEventListener('click', () => {
  const shown = token.type === 'password'
  token.type = shown ? 'text' : 'password'
  reveal.textContent = message(shown ? 'hideToken' : 'showToken')
})

let copyReset: ReturnType<typeof setTimeout> | undefined
copy.addEventListener('click', () => {
  void navigator.clipboard.writeText(origin).then(
    () => {
      copy.textContent = message('copied')
      announce(message('originCopied'))
      clearTimeout(copyReset)
      copyReset = setTimeout(() => {
        copy.textContent = message('copyOrigin')
      }, 2000)
    },
    () => {
      field<HTMLInputElement>('origin').select()
      announce(message('E_CLIP_COPY'))
    },
  )
})

function showImages(granted: boolean, answered = false): void {
  show(images, !granted)
  images.disabled = false
  field('images-state').textContent = granted
    ? message('imagesEnabled')
    : answered
      ? message('imagesRemote')
      : ''
  if (answered) announce(field('images-state').textContent ?? '')
}
void chrome.permissions.contains({ origins: IMAGE_ORIGINS }).then((granted) => showImages(granted))
images.addEventListener('click', () => {
  images.disabled = true
  void chrome.permissions.request({ origins: IMAGE_ORIGINS }).then(
    (granted) => showImages(granted, true),
    () => showImages(false, true),
  )
})

function icon(state: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('check-icon', state)
  svg.innerHTML = ICONS[state]
  return svg
}

function showChecks(result: CheckResult): void {
  checks.replaceChildren(
    ...CHECKS.map(([check, label]) => {
      const item = document.createElement('li')
      const state = result.passed.includes(check)
        ? 'passed'
        : result.failed?.check === check
          ? 'failed'
          : 'waiting'
      item.dataset['state'] = state
      const text = document.createElement('span')
      text.textContent =
        check === 'notebooks' && state === 'passed'
          ? message('checkNotebooksCount', { count: result.notebooks })
          : message(label)
      item.append(icon(state), text)
      if (state === 'failed' && result.failed) {
        const fix = document.createElement('p')
        fix.className = 'caption'
        fix.textContent = message(result.failed.code)
        item.append(fix)
      }
      return item
    }),
  )
  if (!result.failed) {
    const done = document.createElement('li')
    done.className = 'connected'
    done.textContent = message('connected')
    checks.append(done)
  }
  show(checks, true)
  announce(result.failed ? message(result.failed.code) : message('connected'))
}

save.disabled = true
void chrome.storage.local.get(['port', 'token', 'pairedKey']).then(
  (stored) => {
    port.value = String(stored['port'] ?? 27484)
    token.value = String(stored['token'] ?? '')
    connect.disabled = false
    save.disabled = false
    const key = stored['pairedKey']
    if (typeof key === 'string' && key) {
      paired = true
      const current = attempt
      display('loading')
      void new ApiClient(pairedSettings(key), origin).notebooks().then(
        () => {
          if (current === attempt) display('connected')
        },
        (error: unknown) => {
          if (current === attempt)
            display(
              error instanceof Error && error.message === 'E_CLIP_UNVERIFIED'
                ? 'E_CLIP_UNVERIFIED'
                : 'E_CLIP_OFFLINE',
            )
        },
      )
    } else if (token.value) manual.open = true
    else if (location.hash === '#connect') {
      history.replaceState(null, '', location.pathname)
      void pair()
    }
  },
  () => announce(message('E_CLIP_SETTINGS')),
)

field<HTMLFormElement>('settings').addEventListener('submit', (event) => {
  event.preventDefault()
  if (save.disabled) return
  const number = Number(port.value)
  if (!Number.isInteger(number) || number < 1 || number > 65535 || !token.value.trim()) {
    showChecks({
      passed: [],
      failed: { check: 'token', code: 'E_CLIP_SETTINGS' },
      notebooks: 0,
    })
    return
  }
  save.disabled = true
  attempt++
  connect.disabled = true
  save.textContent = message('checking')
  const settings = { port: number, token: token.value.trim() }
  async function verify() {
    const key = (await chrome.storage.local.get('pairedKey'))['pairedKey']
    if (!key) {
      await chrome.storage.local.set(settings)
      return chrome.runtime.sendMessage({ kind: 'check' } satisfies Request)
    }
    const value = await checkManual(new ApiClient(settings, origin))
    if (!value.failed) {
      await chrome.storage.local.set({ ...settings, pairedKey: null })
      paired = false
      display('pairIntro')
    }
    return { value }
  }
  void verify()
    .then((answer: { value?: CheckResult; error?: string } | undefined) => {
      if (!answer?.value) throw new Error(answer?.error ?? 'E_CLIP_API')
      showChecks(answer.value)
    })
    .catch((error: unknown) => {
      showChecks({
        passed: [],
        failed: {
          check: 'connection',
          code: error instanceof Error ? error.message : 'E_CLIP_API',
        },
        notebooks: 0,
      })
    })
    .finally(() => {
      connect.disabled = false
      save.disabled = false
      save.textContent = message('check')
    })
})
