import { lazy, Suspense, useEffect, type ComponentProps } from 'react'
import type { LivePreview as Live, Preview as Body } from './PreviewBody'
import { preparePreview } from './preparation'
import { PreviewFrame } from './PreviewFrame'

export { previewLabels, previewNote, type PreviewNoteFields } from './labels'

const Surface = lazy(() => import('./PreviewBody').then((module) => ({ default: module.Preview })))

function PreviewSurface(props: ComponentProps<typeof Body>) {
  const { core } = props
  useEffect(() => preparePreview(core), [core])
  return (
    <PreviewFrame>
      <Suspense fallback={null}>
        <Surface {...props} />
      </Suspense>
    </PreviewFrame>
  )
}

export { PreviewSurface as Preview }

export function LivePreview(props: ComponentProps<typeof Live>) {
  return <PreviewSurface {...props} />
}
