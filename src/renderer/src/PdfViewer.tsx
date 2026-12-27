import { useEffect, useRef, useState } from 'react'
import {
  getDocument,
  PDFWorker,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
// oxlint-disable-next-line import/default -- Vite's ?url exports the asset URL, not the worker's JS exports.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { writeClipboardText } from './clipboard'
import { fileUri } from '../../core/files'
import { t } from './i18n'
import { Icon } from './icons/Icon'
import { invoke } from './ipc'
import { useModalDialog } from './modalDialog'
import { pdfBytes } from './storage/memory'
import './pdfViewer.css'

async function original(id: string) {
  if (DEVOT_UI_TEST) return pdfBytes(id)
  return new Uint8Array(await invoke<ArrayBuffer>('file_pdf', { id }))
}

function Page({ doc, number }: { doc: PDFDocumentProxy; number: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    const el = canvas.current!
    let cancelled = false
    let task: RenderTask | undefined
    async function paint() {
      const page = await doc.getPage(number)
      if (cancelled) return
      // One bounded canvas, no interactive layer or document actions.
      function atScale(scale = 1) {
        return page.getViewport({ scale })
      }
      const { width, height } = atScale()
      const longestSide = Math.max(width, height)
      const viewport = atScale(Math.min(3, 3072 / longestSide))
      el.width = Math.ceil(viewport.width)
      el.height = Math.ceil(viewport.height)
      task = page.render({ canvas: el, viewport })
      try {
        await task.promise
      } finally {
        page.cleanup()
      }
      if (!cancelled) setStatus('ready')
    }
    void paint().catch(() => {
      if (!cancelled) setStatus('failed')
    })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, number])
  return (
    <>
      {status === 'failed' && <p role="alert">{t('pdf.failed')}</p>}
      {status === 'loading' && <p role="status">{t('pasteFormat.loading')}</p>}
      <canvas hidden={status !== 'ready'} ref={canvas} />
    </>
  )
}

export default function PdfViewer({
  id,
  initialPage = 1,
  onClose,
}: {
  id: string
  initialPage?: number | undefined
  onClose: () => void
}) {
  const dialog = useModalDialog({ onCancel: onClose, returnFocus: 'opener' })
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [failed, setFailed] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [number, setNumber] = useState(1)
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle')
  useEffect(() => {
    if (copy === 'idle') return
    const timer = setTimeout(() => setCopy('idle'), 1600)
    return () => clearTimeout(timer)
  }, [copy])
  const copyPage = () => {
    void writeClipboardText('[PDF · ' + number + '](' + fileUri(id) + '#page=' + number + ')').then(
      () => setCopy('done'),
      () => setCopy('failed'),
    )
  }
  useEffect(() => {
    let cancelled = false
    let port: Worker | undefined
    let worker: PDFWorker | undefined
    let loading: ReturnType<typeof getDocument> | undefined
    async function load() {
      const data = await original(id)
      if (cancelled) return
      port = new Worker(workerUrl, { type: 'module' })
      port.onerror = () => {
        if (!cancelled) setFailed(true)
      }
      worker = PDFWorker.create({ port })
      const assets = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI)
      loading = getDocument({
        data,
        worker,
        useWasm: false,
        wasmUrl: new URL('wasm/', assets).href,
        cMapUrl: new URL('cmaps/', assets).href,
        cMapPacked: true,
        verbosity: 0,
        maxImageSize: 32_000_000,
      })
      const opened = await loading.promise
      if (!cancelled) {
        setNumber(Math.min(initialPage, opened.numPages))
        setDoc(opened)
      }
    }
    void load().catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
      void loading?.destroy().catch(() => console.warn('W_PDF_CLOSE'))
      worker?.destroy()
      port?.terminate()
    }
  }, [id, initialPage])
  const save = () => {
    setSaveFailed(false)
    void invoke('image_save', { id }).catch(() => setSaveFailed(true))
  }
  return (
    <dialog {...dialog} className="image-viewer pdf-viewer" aria-label={t('pdf.label')}>
      <div className="image-viewer-bar">
        <div className="pdf-controls">
          <button
            type="button"
            className="button"
            aria-label={t('pdf.previous')}
            disabled={number === 1}
            onClick={() => setNumber(number - 1)}
          >
            <Icon size="sm" name="nav.back" />
          </button>
          <span aria-live="polite">{doc ? `${number} / ${doc.numPages}` : 'PDF'}</span>
          <button
            type="button"
            className="button"
            aria-label={t('pdf.next')}
            disabled={!doc || number >= doc.numPages}
            onClick={() => setNumber(number + 1)}
          >
            <Icon size="sm" name="nav.forward" />
          </button>
        </div>
        <div className="pdf-controls">
          <button
            type="button"
            className="button"
            onClick={copyPage}
            disabled={!doc}
            aria-live="polite"
            title={t('pdf.copyPage')}
            aria-label={
              copy === 'done'
                ? t('preview.codeCopied')
                : copy === 'failed'
                  ? t('preview.codeCopyFailed')
                  : t('pdf.copyPage')
            }
          >
            <Icon
              size="sm"
              name={
                copy === 'done'
                  ? 'code.copied'
                  : copy === 'failed'
                    ? 'code.copyFailed'
                    : 'code.copy'
              }
            />
          </button>
          <button type="button" className="button pdf-save" onClick={save}>
            {t('pdf.save')}
          </button>
          <button type="button" className="button" onClick={onClose}>
            {t('imageViewer.close')}
          </button>
        </div>
      </div>
      {saveFailed && <p role="alert">{t('pdf.saveFailed')}</p>}
      <div className="image-viewer-stage">
        {failed ? (
          <p role="alert">{t('pdf.failed')}</p>
        ) : doc ? (
          <Page key={number} doc={doc} number={number} />
        ) : (
          <p role="status">{t('pasteFormat.loading')}</p>
        )}
      </div>
    </dialog>
  )
}
