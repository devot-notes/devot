import { releaseProxy } from 'comlink'
import type { StarterTemplate } from '../../src/core/starterTemplates'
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
    const pending = core.preparePreview()
    const [rendered, live, warm] = await Promise.all([
      core.renderPreviewPieces(source, options, []),
      core.renderLivePreview('Live', options, [], 'scope'),
      core.warmPreviewPieces('Sample', options),
    ])
    expect(await pending).toBeUndefined()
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

it('uses the owning window’s catalog on demand for starter previews, creation and editing', async () => {
  vi.stubGlobal('self', {
    console: { warn: console.warn, error: console.error },
    addEventListener: () => {},
    postMessage: () => {},
  })
  const comlink = await vi.importActual<typeof import('comlink')>('comlink')
  const channel = new MessageChannel()
  const core = comlink.wrap<CoreApi>(channel.port2)
  try {
    await import('../../src/renderer/src/core.worker')
    comlink.expose(exposed.worker!, channel.port1)
    const id = 'starter:brainstorming'
    const now = Date.now()
    const storage = () => comlink.proxy(toWire(tempSqliteAdapter('devot-starter-wire-')))
    let title = 'First'
    const read = vi.fn<() => Promise<StarterTemplate[]>>(async () => [
      { id, title, body: '# {{title}}' },
    ])
    await core.init(storage(), 'main', {}, comlink.proxy(read))
    const personal = await core.createTemplate()
    await core.templateDraft(personal, now, null)
    expect(read).not.toHaveBeenCalled()
    expect(await core.templateDraft(id, now, null)).toMatchObject({ title, body: '# First' })
    title = 'Changed'
    expect(await core.read(await core.applyTemplate(id, now, null))).toMatchObject({
      title,
      bodyMd: '# Changed',
    })
    expect(await core.read(await core.saveTemplate(id, {}))).toMatchObject({
      title,
      bodyMd: '# {{title}}',
    })
    const second = async () => [{ id, title: 'Second', body: 'Other' }]
    await core.init(storage(), 'second', { lean: true }, comlink.proxy(second))
    expect(await core.templateDraft(id, now, null)).toMatchObject({
      title: 'Second',
      body: 'Other',
    })
    await core.init(storage(), 'legacy')
    expect(await core.templateDraft(id, now, null)).toMatchObject({ title: 'Brainstorming' })
    expect(read).toHaveBeenCalledTimes(3)
  } finally {
    core[releaseProxy]()
    channel.port1.close()
    channel.port2.close()
    vi.unstubAllGlobals()
  }
})
