import type { Core } from '../core-client'

// One worker per core. Both an idle sample and a visible preview can load the same renderer.
const prepared = new WeakSet<Core>()

export function previewWarmed(core: Core): void {
  prepared.add(core)
}

/** Start the worker side alongside the first visible surface. Rendering still handles load errors. */
export function preparePreview(core: Core): void {
  if (prepared.has(core)) return
  prepared.add(core)
  void core.preparePreview().catch(() => prepared.delete(core))
}
