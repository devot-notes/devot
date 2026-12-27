import { useEffect, useRef, useState } from 'react'
import { writeClipboardText } from './clipboard'
import { t } from './i18n'

const feedback = {
  copied: 'preview.codeCopied',
  failed: 'preview.codeCopyFailed',
} as const

export function CopyTextButton({
  text,
  label,
  warning,
  className,
}: {
  text: string
  label: string
  warning: string
  className?: string
}) {
  const [result, setResult] = useState<{ text: string; status: keyof typeof feedback }>()
  const status = result?.text === text ? result.status : undefined
  const busy = useRef(false)
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(undefined), 1500)
    return () => clearTimeout(timer)
  }, [result])
  async function copy() {
    if (busy.current) return
    busy.current = true
    try {
      await writeClipboardText(text)
      setResult({ text, status: 'copied' })
    } catch {
      console.warn(warning)
      setResult({ text, status: 'failed' })
    } finally {
      busy.current = false
    }
  }
  return (
    <button
      type="button"
      className={className}
      aria-live="polite"
      title={label}
      onClick={() => void copy()}
    >
      {status ? t(feedback[status]) : label}
    </button>
  )
}
