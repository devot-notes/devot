import { ApiClient, pairedSettings, type Note, type Saved, type Settings } from './client'
import { check } from './setup'
import { extension as chrome } from './platform'

export type Request = { kind: 'notebooks' } | { kind: 'check' }

export interface SaveRequest {
  note: Note
  images: boolean
  source: string
}
export type SaveUpdate =
  | { kind: 'images'; done: number; total: number }
  | { kind: 'saved'; saved: Saved }
  | { kind: 'failed'; code: string }

const code = (error: unknown) => (error instanceof Error ? error.message : 'E_CLIP_API')

async function client() {
  const stored = await chrome.storage.local.get(['port', 'token', 'pairedKey'])
  const key = stored['pairedKey']
  const settings: Settings =
    typeof key === 'string' && key
      ? pairedSettings(key)
      : {
          port: Number(stored['port'] ?? 27484),
          token: String(stored['token'] ?? ''),
        }
  return {
    api: new ApiClient(settings, chrome.runtime.getURL('').replace(/\/$/, '')),
    paired: settings.paired,
  }
}

const fromExtensionPage = (sender: chrome.runtime.MessageSender) =>
  sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL(''))

chrome.runtime.onMessage.addListener((request: Request, sender, respond) => {
  if (!fromExtensionPage(sender)) return false
  void (async () => {
    const { api, paired } = await client()
    if (request.kind === 'check') return check(api)
    if (!paired) return api.notebooks()
    try {
      const books = await api.notebooks()
      return [{ id: 'unfiled', name: chrome.i18n.getMessage('unfiled') }, ...books]
    } catch (error) {
      if (code(error) === 'E_CLIP_UNVERIFIED') throw error
      throw new Error(code(error) === 'E_CLIP_CONNECTION' ? 'E_CLIP_OFFLINE' : 'E_CLIP_RECONNECT', {
        cause: error,
      })
    }
  })().then(
    (value) => respond({ value }),
    (error: unknown) => respond({ error: code(error) }),
  )
  return true
})

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'save' || !port.sender || !fromExtensionPage(port.sender)) return
  let open = true
  port.onDisconnect.addListener(() => {
    open = false
  })
  const post = (update: SaveUpdate) => {
    if (open) port.postMessage(update)
  }
  port.onMessage.addListener((request: SaveRequest) => {
    void (async () => {
      const { api, paired } = await client()
      return api
        .save(request.note, request.images ? request.source : undefined, (done, total) =>
          post({ kind: 'images', done, total }),
        )
        .catch((error: unknown) => {
          if (paired && code(error) === 'E_CLIP_CONNECTION') throw new Error('E_CLIP_OFFLINE')
          if (paired && ['E_HTTP_ORIGIN_REFUSED', 'E_HTTP_TOKEN_INVALID'].includes(code(error)))
            throw new Error('E_CLIP_RECONNECT')
          throw error
        })
    })().then(
      (saved) => post({ kind: 'saved', saved }),
      (error: unknown) => post({ kind: 'failed', code: code(error) }),
    )
  })
})

chrome.runtime.onInstalled?.addListener(({ reason }) => {
  if (reason === 'install')
    void chrome.tabs.create({ url: chrome.runtime.getURL('options.html#connect') })
})
