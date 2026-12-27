import { t } from './i18n'
import type { useImageViewport } from './imageViewport'

/** The image presets keep their four-stop Tab loop. Both views take + and −
 * from anywhere in the dialog, including when the stage has keyboard focus. */
export function ViewerZoom({
  zoom,
  presets = false,
}: {
  zoom: ReturnType<typeof useImageViewport>
  presets?: boolean
}) {
  const value = (
    <output aria-live="off" aria-label={t('imageViewer.zoom')}>
      {zoom.percent}%
    </output>
  )
  return (
    <div
      className="image-viewer-scale"
      role="group"
      aria-label={t('imageViewer.zoom')}
      title={t('imageViewer.controls')}
    >
      <button
        type="button"
        className="tool"
        tabIndex={presets ? -1 : 0}
        aria-keyshortcuts="-"
        aria-label={t('graph.zoomOut')}
        title={t('graph.zoomOut')}
        disabled={!zoom.canZoomOut}
        onClick={() => zoom.zoomBy(1 / Math.SQRT2)}
      >
        −
      </button>
      {presets ? (
        value
      ) : (
        <button
          type="button"
          className="button"
          aria-keyshortcuts="0"
          title={t('imageViewer.fit')}
          aria-label={t('imageViewer.fit')}
          onClick={() => zoom.select('fit')}
        >
          {zoom.percent}%
        </button>
      )}
      <button
        type="button"
        className="tool"
        tabIndex={presets ? -1 : 0}
        aria-keyshortcuts="+"
        aria-label={t('graph.zoomIn')}
        title={t('graph.zoomIn')}
        disabled={!zoom.canZoomIn}
        onClick={() => zoom.zoomBy(Math.SQRT2)}
      >
        +
      </button>
    </div>
  )
}
