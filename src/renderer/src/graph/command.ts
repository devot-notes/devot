import { useEffect } from 'react'
import { useStable } from '../stable'

const SHOW_GRAPH = 'devot:show-graph'

/** Opens Global Graph View, optionally focusing one note ID. */
export function requestGraph(focus?: string): void {
  window.dispatchEvent(new CustomEvent(SHOW_GRAPH, { detail: { focus } }))
}

export function useGraphCommand(open: (focus?: string) => void): void {
  const showGraph = useStable(open)
  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<{ focus?: string } | undefined>).detail
      showGraph(detail?.focus)
    }
    window.addEventListener(SHOW_GRAPH, show)
    return () => window.removeEventListener(SHOW_GRAPH, show)
  }, [showGraph])
}
