import { useId, useLayoutEffect, useRef } from 'react'
import { CopyTextButton } from '../CopyTextButton'
import { t } from '../i18n'
import { useImageViewport } from '../imageViewport'
import { useModalDialog } from '../modalDialog'
import { ViewerZoom } from '../ViewerZoom'
import type { DiagramPreview } from './mermaid'

export function DiagramViewer({ diagram, close }: { diagram: DiagramPreview; close: () => void }) {
  const done = useRef<HTMLButtonElement>(null)
  const dialog = useModalDialog({
    onCancel: close,
    followClose: true,
    returnFocus: 'opener',
    onOpen: () => done.current?.focus(),
  })
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const hint = useId()
  useLayoutEffect(() => diagram.mount(host.current!), [diagram])
  const zoom = useImageViewport(stage, host, diagram)
  return (
    <dialog
      {...dialog}
      className="image-viewer diagram-viewer"
      aria-label={diagram.label}
      aria-describedby={hint}
    >
      <div className="image-viewer-bar media-tools">
        <ViewerZoom zoom={zoom} />
        <button
          type="button"
          className="button"
          aria-keyshortcuts="1"
          onClick={() => zoom.select('actual')}
        >
          {t(zoom.actualLimited ? 'imageViewer.maximum' : 'imageViewer.actual')}
        </button>
        <CopyTextButton
          className="button"
          label={t('mermaid.copySource')}
          text={diagram.source}
          warning="W_DIAGRAM_COPY_FAILED"
        />
        <button ref={done} className="button" type="button" onClick={close}>
          {t('imageViewer.close')}
        </button>
      </div>
      <span className="visually-hidden" id={hint}>
        {t('imageViewer.controls')}
      </span>
      <div
        ref={stage}
        className="image-viewer-stage diagram-stage"
        tabIndex={0}
        role="region"
        aria-label={diagram.label}
        aria-describedby={hint}
      >
        <div ref={host} className="diagram-sheet" />
      </div>
    </dialog>
  )
}
