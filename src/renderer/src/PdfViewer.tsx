import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  getDocument,
  PDFWorker,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
// oxlint-disable-next-line import/default -- Vite's ?url exports the asset URL, not the worker's JS exports.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { writeClipboardText } from './clipboard'
import { keyMatches } from './commands/keys'
import { isImeKey } from './ime'
import { PdfOutline } from './pdf/PdfOutline'
import { citationBlock, citedPassages } from './pdf/citations'
import type { PdfNote } from './useImageViewer'
import { Reader } from './pdf/Reader'
import { PageControl } from './pdf/PageControl'
import { pageBox, zoomStep } from './pdf/controls'
import { isPhoneLayout } from './phone/navigation'
import { pageReader, quotePage, readPage } from './pdf/text'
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

function fitPage(stage: HTMLElement, el: HTMLCanvasElement, zoom: number) {
  function place(container: HTMLElement, paper: HTMLCanvasElement) {
    const width = container.clientWidth
    const height = container.clientHeight
    const box = pageBox(width, height, paper.width, paper.height, zoom)
    if (!box) return
    const first = !paper.style.width
    const oldWidth = paper.clientWidth
    const oldHeight = paper.clientHeight
    const x =
      paper.style.width && oldWidth > width ? (container.scrollLeft + width / 2) / oldWidth : 0.5
    const y =
      paper.style.height && oldHeight > height
        ? (container.scrollTop + height / 2) / oldHeight
        : 0.5
    paper.style.width = box.width + 'px'
    paper.style.height = box.height + 'px'
    container.scrollLeft = x * box.width - width / 2
    container.scrollTop = first ? 0 : y * box.height - height / 2
  }
  place(stage, el)
  // A narrower stage may need scrollbars until the canvas has been resized.
  // Change the canvas on the next frame, outside observer delivery.
  let frame: number | undefined
  const observer = new ResizeObserver(() => {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      place(stage, el)
    })
  })
  observer.observe(stage)
  return () => {
    observer.disconnect()
    if (frame !== undefined) cancelAnimationFrame(frame)
  }
}

function Page({ doc, number, zoom }: { doc: PDFDocumentProxy; number: number; zoom: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    const el = canvas.current!
    let cancelled = false
    let task: RenderTask | undefined
    async function paint() {
      const page = await doc.getPage(number)
      if (cancelled) {
        page.cleanup()
        return
      }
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
  useLayoutEffect(() => {
    const el = canvas.current
    const stage = el?.parentElement
    if (status !== 'ready' || !stage || !el) return
    return fitPage(stage, el, zoom)
  }, [status, zoom])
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
  note,
  onClose,
}: {
  id: string
  note?: PdfNote | undefined
  initialPage?: number | undefined
  onClose: () => void
}) {
  const [panel, setPanel] = useState<'outline' | 'reader' | { query: string }>()
  const reader = panel === 'reader' || typeof panel === 'object'
  const outlineButton = useRef<HTMLButtonElement>(null)
  const readerButton = useRef<HTMLButtonElement>(null)
  const [zoom, setZoom] = useState(1)
  const closePanel = () => {
    setPanel(undefined)
    const button = reader ? readerButton : outlineButton
    button.current?.focus()
  }
  const dialog = useModalDialog({
    onCancel: panel ? closePanel : onClose,
    returnFocus: 'opener',
    followClose: true,
  })
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [failed, setFailed] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [number, setNumber] = useState(1)
  const pages = useMemo(
    () =>
      doc
        ? pageReader(
            async (n) => readPage(await doc.getPage(n)),
            (page) => invoke<string>('file_pdf_recognize', { id, page }),
          )
        : undefined,
    [doc, id],
  )
  const [copy, setCopy] = useState<'idle' | 'page' | 'quote' | 'failed'>('idle')
  useEffect(() => {
    if (copy === 'idle') return
    const timer = setTimeout(() => setCopy('idle'), 1600)
    return () => clearTimeout(timer)
  }, [copy])
  const quotes = useMemo(
    () => (note && doc ? () => citedPassages(note.read() ?? '', id, doc.numPages) : undefined),
    [note, doc, id],
  )
  const append = note?.append
    ? (selection: string) => {
        const body = note.read()
        if (body === null) return false
        const block = citationBlock(body, id, number, selection)
        return !!block && note.append!(body, block)
      }
    : undefined
  const copyPage = (selection = '') => {
    void writeClipboardText(quotePage(id, number, selection)).then(
      () => setCopy(selection ? 'quote' : 'page'),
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
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (!doc || isImeKey(event.nativeEvent)) return
    if (keyMatches('Mod+F', event)) {
      event.preventDefault()
      if (reader) dialog.ref.current?.querySelector<HTMLInputElement>('.pdf-reader input')?.select()
      else setPanel('reader')
      return
    }
    if (event.target instanceof HTMLInputElement || event.metaKey || event.altKey || event.ctrlKey)
      return
    if (event.key === '+' || event.key === '=') setZoom((z) => zoomStep(z, 1))
    else if (event.key === '-') setZoom((z) => zoomStep(z, -1))
    else if (event.key === '0') setZoom(1)
    else if (event.key === 'ArrowLeft' || event.key === 'PageUp')
      setNumber((n) => Math.max(1, n - 1))
    else if (event.key === 'ArrowRight' || event.key === 'PageDown')
      setNumber((n) => Math.min(doc.numPages, n + 1))
    else if (event.key === 'Home') setNumber(1)
    else if (event.key === 'End') setNumber(doc.numPages)
    else return
    event.preventDefault()
  }
  const save = () => {
    setSaveFailed(false)
    void invoke('image_save', { id }).catch(() => setSaveFailed(true))
  }
  return (
    <dialog
      {...dialog}
      onKeyDown={onKeyDown}
      className="image-viewer pdf-viewer"
      aria-label={t('pdf.label')}
    >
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
          <span aria-live="polite">
            {doc ? <PageControl page={number} total={doc.numPages} go={setNumber} /> : 'PDF'}
          </span>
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
        <div className="pdf-controls pdf-zoom">
          <button
            type="button"
            className="button"
            aria-label={t('pdf.zoomOut')}
            disabled={!doc || zoom === 1}
            onClick={() => setZoom(zoomStep(zoom, -1))}
          >
            −
          </button>
          <button
            type="button"
            className="pdf-page-number"
            title={t('imageViewer.fit')}
            disabled={!doc}
            onClick={() => setZoom(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="button"
            aria-label={t('pdf.zoomIn')}
            disabled={!doc || zoom === 4}
            onClick={() => setZoom(zoomStep(zoom, 1))}
          >
            +
          </button>
        </div>
        <div className="pdf-controls">
          <button
            type="button"
            className="button"
            ref={outlineButton}
            disabled={!doc}
            aria-pressed={panel === 'outline'}
            title={t('pdf.outline')}
            aria-label={t('pdf.outline')}
            onClick={() => (panel === 'outline' ? closePanel() : setPanel('outline'))}
          >
            <Icon name="outline" size="sm" />
          </button>
          <button
            type="button"
            className="button"
            ref={readerButton}
            disabled={!doc}
            aria-pressed={reader}
            title={t('pdf.read')}
            aria-label={t('pdf.read')}
            onClick={() => (reader ? closePanel() : setPanel('reader'))}
          >
            <Icon size="sm" name="search" />
          </button>
          <button
            type="button"
            className="button"
            onClick={() => copyPage()}
            disabled={!doc}
            aria-live="polite"
            title={t('pdf.copyPage')}
            aria-label={
              copy === 'page' || copy === 'quote'
                ? t('preview.codeCopied')
                : copy === 'failed'
                  ? t('preview.codeCopyFailed')
                  : t('pdf.copyPage')
            }
          >
            <Icon
              size="sm"
              name={
                copy === 'page' || copy === 'quote'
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
      {copy !== 'idle' && (
        <span className="pdf-feedback" role="status">
          {copy === 'failed'
            ? t('preview.codeCopyFailed')
            : copy === 'quote'
              ? t('pdf.quoteCopied')
              : t('pdf.pageLinkCopied')}
        </span>
      )}
      <div className="pdf-workspace">
        <div className="image-viewer-stage" tabIndex={0}>
          {failed ? (
            <p role="alert">{t('pdf.failed')}</p>
          ) : doc ? (
            <Page key={number} doc={doc} number={number} zoom={zoom} />
          ) : (
            <p role="status">{t('pasteFormat.loading')}</p>
          )}
        </div>
        {panel === 'outline' && doc && (
          <PdfOutline
            onQuote={(n, query) => {
              setNumber(n)
              setPanel({ query })
            }}
            id={id}
            note={note}
            doc={doc}
            page={number}
            go={setNumber}
          />
        )}
        {reader && doc && pages && (
          <Reader
            quotes={quotes}
            initialQuery={typeof panel === 'object' ? panel.query : undefined}
            append={append}
            page={number}
            total={doc.numPages}
            go={setNumber}
            read={pages.read}
            scan={isPhoneLayout(navigator.userAgent) ? undefined : pages.scan}
            copy={copyPage}
          />
        )}
      </div>
    </dialog>
  )
}
