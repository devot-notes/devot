import { useCallback, useEffect, useRef, useState } from 'react'
import { writeClipboardText } from '../clipboard'
import { formatNumber } from '../format'
import { currentLocale, format, t, type MessageKey } from '../i18n'
import { ProductMark } from '../icons/ProductMark'
import { invoke } from '../ipc'
import { useModalDialog } from '../modalDialog'
import {
  canConfigure,
  configure,
  firstConnection,
  guideScope,
  readGuide,
  type Guide,
} from './aiSetupState'
import { CLIENTS, ClientDisclosure, STATE_TEXT } from './IntegrationsSection'
import type { McpClient } from './mcpConfigs'
import './aiSetup.css'

export function AiSetup({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<Guide>()
  const [choice, choose] = useState<McpClient>()
  const [error, setError] = useState<MessageKey>()
  const [writing, setWriting] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const revision = useRef(0)
  const dialog = useModalDialog({ onCancel: onClose, busy })
  const refresh = useCallback(() => {
    if (lock.current) return
    const at = ++revision.current
    void readGuide().then(
      (next) => {
        if (at !== revision.current) return
        setView(next)
        setWriting(false)
        setError(undefined)
        choose((id) => id ?? next.setup.clients.find((c) => c.state === 'connected')?.client)
      },
      () => {
        if (at !== revision.current) return
        setView(undefined)
        setError('integrations.setupFailed')
      },
    )
  }, [])
  useEffect(() => {
    const invalidate = () => {
      revision.current++
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      invalidate()
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  const client = view?.setup.clients.find((c) => c.client === choice)
  const title = choice && CLIENTS.find((c) => c.connects === choice)?.title
  const linked = client?.state === 'connected'
  const enabled = linked && view?.access.enabled
  const ready = enabled && view.access.reachable && !view.access.problem
  const books = view?.books
  const empty = books?.allowed === 0
  const connect = !!(view && client && canConfigure(view, client.client))
  const act = async () => {
    if (lock.current || !view || !client) return
    lock.current = true
    const at = ++revision.current
    setBusy(true)
    setError(undefined)
    try {
      const next = ready ? view : await configure(view, client.client, writing)
      if (at !== revision.current) return
      setView(next)
      if (next.access.reachable && !next.access.problem && (ready || next.books.allowed === 0)) {
        await invoke('ai_access_picker_open')
      }
    } catch {
      if (at === revision.current) {
        setView(undefined)
        setError('integrations.changeFailed')
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const action = ready
    ? 'integrations.guideBooks'
    : linked
      ? 'mcpAccess.enabled'
      : empty
        ? 'integrations.guideNext'
        : 'integrations.connect'
  return (
    <dialog
      {...dialog}
      className="sheet ai-setup integration-confirm"
      aria-labelledby="guide-title"
    >
      <h2 className="sheet-title" id="guide-title">
        {t('integrations.guide')}
      </h2>
      <p className="sheet-detail">{t('integrations.guideIntro')}</p>
      <div className="ai-setup-body">
        {view && books ? (
          <>
            <div
              className="ai-setup-choices"
              role="radiogroup"
              aria-label={t('integrations.clientsTitle')}
            >
              {CLIENTS.map(({ connects: id, title: key }) => {
                if (!id || !view.setup.clients.some((c) => c.client === id)) return null
                return (
                  <label key={id}>
                    <input
                      type="radio"
                      name="guide-client"
                      disabled={busy}
                      checked={choice === id}
                      onChange={() => {
                        choose(id)
                        setWriting(false)
                        setCopied(false)
                        setError(undefined)
                      }}
                    />
                    <ProductMark name={id === 'claudeDesktop' ? 'claude' : id} />
                    {t(key)}
                  </label>
                )
              })}
            </div>
            <p className="ai-setup-access">
              <strong>
                {t(guideScope(view, writing) === 'read' ? 'mcpAccess.read' : 'mcpAccess.readWrite')}
              </strong>
              <span>
                {format(t('aiSettings.notebooksCount'), {
                  allowed: formatNumber(books.allowed, currentLocale()),
                  notebooks: formatNumber(books.notebooks, currentLocale()),
                })}
              </span>
              {connect && firstConnection(view) ? (
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={writing}
                    onChange={(e) => setWriting(e.currentTarget.checked)}
                  />
                  {t('integrations.guideWrite')}
                </label>
              ) : null}
            </p>
            <p className="sheet-detail">{t('integrations.guideSharing')}</p>
            {!books.notebooks ? (
              <p role="status">{t('integrations.noNotebooks')}</p>
            ) : client && title ? (
              <>
                {ready && !empty ? (
                  <div role="status">
                    <p>
                      {format(
                        t(
                          client.via === 'file'
                            ? 'integrations.guideRestart'
                            : 'integrations.guideSession',
                        ),
                        { client: t(title) },
                      )}
                    </p>
                    <p className="integration-config">{t('integrations.guidePrompt')}</p>
                    <button
                      type="button"
                      className="button"
                      onClick={() => {
                        void writeClipboardText(t('integrations.guidePrompt')).then(
                          () => setCopied(true),
                          () => setError('integrations.copyFailed'),
                        )
                      }}
                    >
                      {t(copied ? 'integrations.guideCopied' : 'integrations.guideCopy')}
                    </button>
                  </div>
                ) : ready ? (
                  <p role="status">{t('integrations.configuredNoBooks')}</p>
                ) : enabled ? (
                  <p role="status">
                    {t(
                      view.access.problem === 'E_MCP_KEYCHAIN_WAITING'
                        ? 'mcpAccess.keychainWaiting'
                        : 'mcpAccess.notReachable',
                    )}
                  </p>
                ) : linked ? (
                  <p>{t('integrations.guideEnable')}</p>
                ) : connect ? (
                  <ClientDisclosure
                    connecting
                    status={client}
                    client={t(title)}
                    access={view.access}
                  />
                ) : (
                  <p role="status">
                    {t(
                      view.setup.temporary
                        ? 'integrations.temporary'
                        : client.state === 'notConnected'
                          ? 'integrations.setupFailed'
                          : STATE_TEXT[client.state],
                    )}
                  </p>
                )}
              </>
            ) : null}
          </>
        ) : null}
        {error ? (
          <p className="sheet-error" role="alert">
            {t(error)}
          </p>
        ) : null}
      </div>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={onClose} disabled={busy}>
          {t('integrations.guideClose')}
        </button>
        {error || (enabled && !ready) ? (
          <button type="button" className="button button-default" disabled={busy} onClick={refresh}>
            {t('integrations.guideRefresh')}
          </button>
        ) : (
          <button
            type="button"
            className="button button-default"
            disabled={busy || !books?.notebooks || !(linked || connect)}
            onClick={() => void act()}
          >
            {t(action)}
          </button>
        )}
      </div>
    </dialog>
  )
}
