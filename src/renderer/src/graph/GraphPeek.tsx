import { useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react'
import type { GraphView } from '../../../core/graph'
import type { LoadPreview, NotePreview } from '../notePreview'
import { sizes } from '../theme/tokens'
import { format, t } from '../i18n'

type Loaded = NotePreview & { id: string }

export function peekLoader(load: LoadPreview, show: (value: Loaded | undefined) => void) {
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return (id?: string) => {
    clearTimeout(timer)
    const request = ++generation
    show(undefined)
    if (!id) return
    timer = setTimeout(() => {
      void load(id)
        .then((preview) => {
          if (preview && request === generation) show({ ...preview, id })
        })
        .catch(() => undefined)
    }, Number.parseFloat(sizes['motion.delay.tooltip']))
  }
}

export type PeekHandle = (id?: string) => void

export function GraphPeek({
  view,
  load,
  ref,
}: {
  view: GraphView
  load: LoadPreview
  ref: Ref<PeekHandle>
}) {
  const [preview, show] = useState<Loaded>()
  const peek = useMemo(() => peekLoader(load, show), [load])
  useImperativeHandle(ref, () => peek, [peek])
  useEffect(() => () => peek(), [peek])
  const index = preview ? view.notes.findIndex((n) => n.id === preview.id) : -1
  const note = view.notes[index]
  if (!note || !preview) return null
  let semantic = 0
  for (const edge of view.edges) {
    if (edge.kind === 'semantic' && (edge.source === index || edge.target === index)) semantic++
  }
  return (
    <aside className="graph-peek" role="status">
      <strong>{preview.title || note.title}</strong>
      {preview.excerpt && <p>{preview.excerpt}</p>}
      <span>
        {format(t('graph.peekStats'), {
          incoming: String(note.inLinks),
          outgoing: String(note.outLinks),
          semantic: String(semantic),
        })}
      </span>
    </aside>
  )
}
