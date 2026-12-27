import { clamp } from '../../../core/clamp'
import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { useModalDialog } from '../modalDialog'
import type { DiagramPreview } from './mermaid'

export function DiagramViewer({ diagram, close }: { diagram: DiagramPreview; close: () => void }) {
  const dialog = useModalDialog({ onCancel: close, followClose: true })
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const [zoom, setZoom] = useState(1)
  const last = useRef(1)
  useLayoutEffect(() => diagram.mount(host.current!), [diagram])
  useLayoutEffect(() => {
    const el = stage.current!
    const ratio = zoom / last.current
    el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2
    el.scrollTop = (el.scrollTop + el.clientHeight / 2) * ratio - el.clientHeight / 2
    last.current = zoom
  }, [zoom])
  const zoomBy = (factor: number) => setZoom((z) => clamp(z * factor, 1, 8))
  return (
    <dialog
      {...dialog}
      className="image-viewer diagram-viewer"
      aria-label={diagram.label}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === '+' || e.key === '=') zoomBy(2)
        else if (e.key === '-') zoomBy(0.5)
        else if (e.key === '0') setZoom(1)
        else return
        e.preventDefault()
      }}
    >
      <div className="image-viewer-bar">
        <div className="diagram-tools">
          <button
            className="button"
            type="button"
            aria-label={t('graph.zoomOut')}
            disabled={zoom <= 1}
            onClick={() => zoomBy(0.5)}
          >
            −
          </button>
          <button
            className="button"
            type="button"
            title={t('imageViewer.fit')}
            onClick={() => setZoom(1)}
          >
            {zoom * 100}%
          </button>
          <button
            className="button"
            type="button"
            aria-label={t('graph.zoomIn')}
            disabled={zoom >= 8}
            onClick={() => zoomBy(2)}
          >
            +
          </button>
        </div>
        <button className="button" type="button" onClick={close}>
          {t('imageViewer.close')}
        </button>
      </div>
      <div
        ref={stage}
        className="image-viewer-stage diagram-stage"
        data-pan={zoom > 1}
        tabIndex={0}
        onPointerDown={(e) => {
          if (zoom <= 1 || e.button !== 0 || !e.isPrimary) return
          const el = e.currentTarget
          el.setPointerCapture(e.pointerId)
          drag.current = {
            id: e.pointerId,
            x: e.clientX + el.scrollLeft,
            y: e.clientY + el.scrollTop,
          }
        }}
        onLostPointerCapture={() => {
          drag.current = undefined
        }}
        onPointerMove={(e) => {
          const p = drag.current
          if (p?.id !== e.pointerId) return
          e.currentTarget.scrollLeft = p.x - e.clientX
          e.currentTarget.scrollTop = p.y - e.clientY
        }}
      >
        <div
          ref={host}
          className="diagram-sheet"
          style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}
        />
      </div>
    </dialog>
  )
}
