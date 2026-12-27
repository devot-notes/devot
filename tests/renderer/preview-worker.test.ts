import { releaseProxy } from 'comlink'
import { expect, it, vi } from 'vitest'
import type { CoreApi } from '../../src/renderer/src/core.worker'
import { toWire } from '../../src/renderer/src/storage/wire'
import { labels } from '../support/preview-html'
import { tempSqliteAdapter } from '../support/sqlite-adapter'

const exposed = vi.hoisted((): { worker?: CoreApi } => ({}))
vi.mock('comlink', async (importOriginal) => ({
  ...(await importOriginal<typeof import('comlink')>()),
  expose: (worker: CoreApi) => {
    exposed.worker = worker
  },
}))
const starts = vi.hoisted(() => vi.fn<() => void>())
vi.mock('../../src/core/preview/live', async (original) => {
  const m = await original<typeof import('../../src/core/preview/live')>()
  return {
    ...m,
    createLivePreviewRenderer: (...args: Parameters<typeof m.createLivePreviewRenderer>) => {
      starts()
      return m.createLivePreviewRenderer(...args)
    },
  }
})

it('starts one preview for concurrent requests and honors plugin changes before and after loading', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    await core.init(toWire(tempSqliteAdapter('devot-preview-start-')), 'main')
    await core.list()
    const options = { labels, loadedEmbeds: [] }
    const release = vi.fn<() => void>()
    const first = vi.fn<(key: string, source: string) => Promise<string>>(async () => '**First**')
    const specs = [{ key: 'example/result', language: 'result', output: 'markdown' as const }]
    core.setPluginRenderers(specs, Object.assign(first, { [releaseProxy]: release }))
    core.pluginNotesChanged()
    core.forgetShownPieces()
    expect(starts).not.toHaveBeenCalled()
    const source = '~~~result\nvalue\n~~~'
    const [rendered, live, warm] = await Promise.all([
      core.renderPreviewPieces(source, options, []),
      core.renderLivePreview('Live', options, [], 'scope'),
      core.warmPreviewPieces('Sample', options),
    ])
    expect(starts).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(rendered)).toContain('First')
    expect(live.lines).toBe(1)
    expect(JSON.stringify(warm)).toContain('Sample')
    const known = rendered.map((piece) => piece.key)
    const reused = await core.renderPreviewPieces(source, options, known)
    expect(reused.map((piece) => piece.key)).toEqual(known)
    expect(first).toHaveBeenCalledTimes(1)
    core.pluginNotesChanged()
    const fresh = await core.renderPreviewPieces(source, options, known)
    expect(fresh[0]!.key).not.toBe(known[0])
    expect(first).toHaveBeenCalledTimes(2)
    core.setPluginRenderers(specs, async () => '**Second**')
    expect(release).toHaveBeenCalledTimes(1)
    const updated = await core.renderLivePreview(source, options, known, 'scope')
    expect(JSON.stringify(updated.pieces)).toContain('Second')
    expect(starts).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

const created = vi.hoisted(() => vi.fn<() => void>())
vi.mock('../../src/core/templates', async (original) => {
  const m = await original<typeof import('../../src/core/templates')>()
  return {
    ...m,
    createTemplateService: (options: Parameters<typeof m.createTemplateService>[0]) => {
      created()
      return m.createTemplateService(options)
    },
  }
})

it('lists and counts without creating templates, then shares one template service per library', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  try {
    await import('../../src/renderer/src/core.worker')
    const core = exposed.worker!
    created.mockClear()
    await core.init(toWire(tempSqliteAdapter('devot-templates-first-')), 'first')
    expect(await core.listWithTemplates()).toEqual({ notes: [], templates: [] })
    expect((await core.noteTally('one two')).words).toBe(2)
    expect(
      await core.noteFrontMatter('---\ncolor: blue\n---', undefined, 'Untitled'),
    ).toMatchObject({
      kind: 'properties',
      rows: [{ key: 'color', value: { kind: 'text', text: 'blue' } }],
    })
    expect(created).not.toHaveBeenCalled()
    const settings = { dailyTitleFormat: 'iso' as const, dailyTemplate: null, dailyNotebook: null }
    const now = Date.now()
    const daily = await Promise.all([
      core.openTodaysNote(settings, now, true),
      core.openTodaysNote(settings, now, true),
    ])
    expect(daily[0]!.id).toBe(daily[1]!.id)
    const first = await core.createTemplate()
    expect((await core.listWithTemplates()).templates.map((t) => t.id)).toEqual([first])
    expect(created).toHaveBeenCalledTimes(1)
    await core.init(toWire(tempSqliteAdapter('devot-templates-second-')), 'second', { lean: true })
    expect(await core.listWithTemplates()).toEqual({ notes: [], templates: [] })
    const second = await core.createTemplate()
    expect((await core.listWithTemplates()).templates.map((t) => t.id)).toEqual([second])
    expect(created).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})
