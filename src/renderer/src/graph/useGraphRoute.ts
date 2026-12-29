import { useEffect, useMemo, useState } from 'react'
import type { GraphView } from '../../../core/graph'
import type { Core } from '../core-client'
import { DB_CHANGED } from '../externalChanges'
import { graphReads } from './graphReads'
import type { PathSelection } from './GraphPathPanel'

export function useGraphRoute(
  core: Core | undefined,
  base: GraphView | undefined,
  selection: PathSelection | undefined,
  scope: readonly string[] | undefined,
) {
  const ready = !!base
  const request = useMemo(() => {
    if (!core || !ready || !selection?.extended || !selection.source || !selection.target) return
    const { source, target, directed } = selection
    return { read: () => core.graphRoute(source, target, directed, scope) }
  }, [core, ready, selection, scope])
  const [result, setResult] = useState<{ request: typeof request; value: GraphView | 'failed' }>()
  useEffect(() => {
    if (!request) return
    const reader = graphReads(
      request.read,
      (value) => setResult({ request, value }),
      () => setResult({ request, value: 'failed' }),
    )
    reader.start()
    window.addEventListener(DB_CHANGED, reader.changed)
    return () => {
      window.removeEventListener(DB_CHANGED, reader.changed)
      reader.dispose()
    }
  }, [request])
  if (!request) return
  if (result?.request !== request) return 'pending'
  return result.value
}
