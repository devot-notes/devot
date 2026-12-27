import { useEffect, useState, type ComponentProps } from 'react'
import { sheetOpen } from '../commands/dispatch'
import { isImeKey } from '../ime'
import { t } from '../i18n'
import { useStable } from '../stable'

type Module = typeof import('./GraphView')
let loaded: Module | undefined

/** The graph query starts on mount. A suspense retry delay would also delay that
 * first read, so hand off to the tools as soon as their module is available. */
export function GraphScreen(props: ComponentProps<Module['GraphView']>) {
  const [screen, setScreen] = useState(() => loaded)
  const [failed, setFailed] = useState(false)
  const close = useStable(props.onClose)
  useEffect(() => {
    if (screen) return
    let alive = true
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeKey(event) || sheetOpen()) return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', escape)
    if (!failed)
      void import('./GraphView').then(
        (module) => {
          loaded = module
          if (alive) setScreen(module)
        },
        () => {
          if (alive) setFailed(true)
        },
      )
    return () => {
      alive = false
      window.removeEventListener('keydown', escape)
    }
  }, [screen, failed, close])
  if (screen) return <screen.GraphView {...props} />
  return (
    <section className="graph-view" aria-label={t('graph.title')}>
      {failed ? (
        <p role="alert" className="graph-empty">
          {t('graph.failed')}
          <button type="button" className="graph-pill-btn" onClick={() => setFailed(false)}>
            {t('graph.retry')}
          </button>
          <button type="button" className="graph-pill-btn" onClick={props.onClose}>
            {t('graph.close')}
          </button>
        </p>
      ) : (
        <p role="status" className="graph-empty pending-text">
          {t('graph.loading')}
        </p>
      )}
    </section>
  )
}
