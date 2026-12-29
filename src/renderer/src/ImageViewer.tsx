import { lazy, Suspense, useId, useRef } from 'react'
import type { PdfNote } from './useImageViewer'
import { format, t } from './i18n'
import { useImageViewport } from './imageViewport'
import { ViewerZoom } from './ViewerZoom'
import { useSegmentSlide } from './segmentSlide'
import { useModalDialog } from './modalDialog'

const PdfViewer = lazy(() => import('./PdfViewer'))

interface RasterImage {
  src: string
  alt: string
}

export type ViewedImage = RasterImage | { pdfId: string; page?: number; note?: PdfNote }

export function ImageViewer({ image, onClose }: { image: ViewedImage; onClose: () => void }) {
  if ('pdfId' in image)
    return (
      <Suspense fallback={null}>
        <PdfViewer
          key={image.pdfId + ':' + (image.page ?? 1)}
          id={image.pdfId}
          note={image.note}
          initialPage={image.page}
          onClose={onClose}
        />
      </Suspense>
    )
  return <RasterViewer image={image} onClose={onClose} />
}

function RasterViewer({ image, onClose }: { image: RasterImage; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog({
    onCancel: onClose,
    returnFocus: 'opener',
    followClose: true,
    onOpen: () => close.current?.focus(),
  })
  const shown = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const hint = useId()
  const zoom = useImageViewport(stage, shown, image.src)
  const zoomGroup = useRef<HTMLDivElement>(null)
  useSegmentSlide(zoomGroup, zoom.mode === 'actual' ? 1 : zoom.mode === 'fit' ? 0 : -1)

  return (
    <dialog
      {...dialog}
      className="image-viewer"
      aria-label={
        image.alt ? format(t('imageViewer.labelNamed'), { alt: image.alt }) : t('imageViewer.label')
      }
      aria-describedby={hint}
      data-zoom={zoom.mode}
    >
      <div className="image-viewer-bar media-tools">
        <div ref={zoomGroup} className="segmented" role="group" aria-label={t('imageViewer.zoom')}>
          <button
            type="button"
            className="segment image-viewer-zoom"
            aria-pressed={zoom.mode === 'fit'}
            aria-keyshortcuts="0"
            onClick={() => zoom.select('fit')}
          >
            {t('imageViewer.fit')}
          </button>
          <button
            type="button"
            className="segment image-viewer-zoom"
            aria-pressed={zoom.mode === 'actual'}
            aria-keyshortcuts="1"
            onClick={() => zoom.select('actual')}
          >
            {t('imageViewer.actual')}
          </button>
        </div>
        <ViewerZoom zoom={zoom} presets />
        <button type="button" className="button" onClick={onClose} ref={close}>
          {t('imageViewer.close')}
        </button>
      </div>
      <span className="visually-hidden" id={hint}>
        {t('imageViewer.controls')}
      </span>
      <div
        ref={stage}
        className="image-viewer-stage"
        tabIndex={0}
        role="region"
        aria-label={t('imageViewer.label')}
        aria-describedby={hint}
      >
        <img
          ref={shown}
          className="image-viewer-image"
          src={image.src}
          alt={image.alt}
          draggable={false}
        />
      </div>
    </dialog>
  )
}
