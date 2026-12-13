import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ConfirmDialog } from './ConfirmDialog'
import { Notice } from './Notices'
import { format, registerMessages, t } from './i18n'
import { messages } from './i18n/en/browserExtensions'
import { invoke } from './ipc'

registerMessages(messages)

export function ClipperLink({ id, close }: { id: string; close: () => void }) {
  const [result, setResult] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (result) return <Notice text={result} onDismiss={close} />
  if (busy) return null
  return createPortal(
    <ConfirmDialog
      opaque
      message={t('browserExtensions.pairTitle')}
      detail={format(t('browserExtensions.pairDetail'), {
        pairingCode: id.slice(0, 8).toUpperCase(),
      })}
      confirm={t('browserExtensions.connect')}
      onCancel={close}
      onConfirm={() => {
        setBusy(true)
        void invoke('clipper_connect', { id }).then(
          () => setResult(t('browserExtensions.connected')),
          () => setResult(t('browserExtensions.connectFailed')),
        )
      }}
    />,
    document.body,
  )
}
