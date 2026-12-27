import type { NoteService, PluginRendererSpec, RenderPluginBlock } from '../../core'
import { createLivePreviewRenderer } from '../../core/preview/live'
import {
  createPieceRenderer,
  createPreviewRegistry,
  PIECE_LENGTH,
  renderPreview,
} from '../../core/preview'
import { createBlockSplitter, shareSplitter } from '../../core/preview/blocks'

export interface PreviewPlugins {
  specs: PluginRendererSpec[]
  render: RenderPluginBlock
}

export function createWorkerPreview(
  required: () => NoteService,
  initial: PreviewPlugins | undefined,
) {
  // One piece renderer for the window's life, so piece keys never repeat; the plugins' renderers change under it.
  const registry = (plugins?: PreviewPlugins) =>
    plugins
      ? createPreviewRegistry({
          builtins: true,
          plugins: { ...plugins, linkTargets: (ids) => required().linkTargets(ids) },
        })
      : createPreviewRegistry({ builtins: true })
  let previewRegistry = registry(initial)
  let pluginRevision = 0
  let pluginNotesRevision = 0
  let pluginLanguages: readonly string[] = initial?.specs.map((s) => s.language) ?? []
  const noteSplitter = shareSplitter(createBlockSplitter(PIECE_LENGTH, { localEdits: true }))
  const pieces = createPieceRenderer({
    capacity: 300_000,
    split: noteSplitter(),
    registry: {
      register: (renderer) => previewRegistry.register(renderer),
      ids: () => previewRegistry.ids(),
      renderers: () => previewRegistry.renderers(),
    },
    pluginLanguages: () => pluginLanguages,
  })

  const pluginRevisions = () => ({
    pluginRenderers: pluginRevision,
    pluginNotes: pluginNotesRevision,
  })

  /** A language a plugin here draws is drawn live, so its kept drawings are not shown. */
  function withoutDrawnLanguages<T extends { keptLanguages?: readonly string[] }>(options: T): T {
    if (!options.keptLanguages) return options
    const { keptLanguages, ...rest } = options
    const languages = keptLanguages.filter((l) => !pluginLanguages.includes(l))
    return (languages.length > 0 ? { ...rest, keptLanguages: languages } : rest) as T
  }

  const livePreview = createLivePreviewRenderer({
    renderHead: (markdown, options, known, characters) =>
      pieces.head(
        markdown,
        { ...withoutDrawnLanguages(options), ...pluginRevisions() },
        known,
        characters,
      ),
    renderPieces: (markdown, options, known) =>
      pieces(markdown, { ...withoutDrawnLanguages(options), ...pluginRevisions() }, known),
    linkTargets: (ids, embeds) => required().linkTargets(ids, embeds),
    onTargetsFailed: () => console.warn('W_LINK_TARGETS_FAILED'),
    split: noteSplitter(),
  })

  return {
    renderPreview,
    livePreview,
    pieces,
    pluginRevisions,
    setPlugins(plugins: PreviewPlugins) {
      previewRegistry = registry(plugins)
      pluginLanguages = plugins.specs.map((s) => s.language)
      pluginRevision++
    },
    notesChanged() {
      pluginNotesRevision++
    },
  }
}
