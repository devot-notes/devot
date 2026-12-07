import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { run, type Io } from '../../plugin-kit/src/cli'
import { readPackage } from '../../plugin-kit/src/package'
import { PLUGIN_API_VERSION } from '../../src/core/plugins/manifest'
import { parseThemeFile } from '../../src/core/plugins/themeFile'
import { readPluginThemes, THEME_COLORS } from '../../src/renderer/src/theme/pluginThemes'
import { tempDir } from '../support/temp-dirs'

function io(cwd: string) {
  const out: string[] = []
  const err: string[] = []
  const given: Io = { cwd, out: (line) => out.push(line), err: (line) => err.push(line) }
  return { given, out, err }
}

describe('starter plugin example', () => {
  const dir = 'plugins/examples/starter-plugin'

  it('validates and packs with devot-plugin', () => {
    const pkg = readPackage(dir)
    expect(pkg.manifest.id).toBe('com.example.starter-plugin')
    expect(pkg.manifest.apiVersion).toBe(PLUGIN_API_VERSION)
    expect(pkg.manifest.contributes.slashMenu).toEqual([{ command: 'insert-timestamp' }])

    const checked = io(process.cwd())
    expect(run(['validate', dir], checked.given)).toBe(0)
    expect(checked.err).toEqual([])

    const outDir = tempDir('devot-starter-plugin-')
    const outZip = join(outDir, 'starter-plugin.zip')
    const packed = io(process.cwd())
    expect(run(['pack', dir, '--out', outZip], packed.given)).toBe(0)
    expect(existsSync(outZip)).toBe(true)
  })

  it('registers working command and preview handlers', async () => {
    const commands = new Map<string, () => Promise<void> | void>()
    const renderers = new Map<string, (source: string) => string | null>()
    let selectionText = 'hello world'
    const inserts: { text: string; replacing?: string }[] = []

    const fakeDevot = {
      commands: {
        handle(id: string, fn: () => Promise<void> | void) {
          commands.set(id, fn)
        },
      },
      preview: {
        handle(id: string, fn: (source: string) => string | null) {
          renderers.set(id, fn)
        },
      },
      note: {
        async selection() {
          return { from: 0, to: selectionText.length, text: selectionText }
        },
        async insert(text: string, options?: { replacing?: string }) {
          inserts.push({
            text,
            ...(options?.replacing === undefined ? {} : { replacing: options.replacing }),
          })
        },
      },
    }

    const script = readFileSync(join(dir, 'main.js'), 'utf8')
    new Function('devot', script)(fakeDevot)

    expect([...commands.keys()].sort()).toEqual(['insert-timestamp', 'upper-case'])
    expect([...renderers.keys()]).toEqual(['starter-callout'])

    await commands.get('upper-case')!()
    expect(inserts[0]).toEqual({ text: 'HELLO WORLD', replacing: 'hello world' })

    selectionText = ''
    await commands.get('upper-case')!()
    expect(inserts).toHaveLength(1)

    await commands.get('insert-timestamp')!()
    expect(inserts[1]?.text).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/)
    expect(inserts[1]?.replacing).toBe('')

    const render = renderers.get('starter-callout')!
    expect(render('Line one\nLine two')).toBe('> Line one\n> Line two')
    expect(render('   \n  ')).toBeNull()
  })
})

describe('starter theme example', () => {
  const dir = 'plugins/examples/starter-theme'

  it('validates and packs with devot-plugin', () => {
    const pkg = readPackage(dir)
    expect(pkg.manifest.id).toBe('com.example.starter-theme')
    expect(pkg.manifest.apiVersion).toBe(PLUGIN_API_VERSION)
    expect(pkg.manifest.permissions).toEqual(['themes'])
    expect(pkg.manifest.contributes.themes.map((t) => t.appearance)).toEqual(['light', 'dark'])

    const checked = io(process.cwd())
    expect(run(['validate', dir], checked.given)).toBe(0)
    expect(checked.err).toEqual([])

    const outDir = tempDir('devot-starter-theme-')
    const outZip = join(outDir, 'starter-theme.zip')
    const packed = io(process.cwd())
    expect(run(['pack', dir, '--out', outZip], packed.given)).toBe(0)
    expect(existsSync(outZip)).toBe(true)
  })

  it('uses only known overridable THEME_COLORS tokens in both palettes', () => {
    const pkg = readPackage(dir)
    const offered = pkg.manifest.contributes.themes.map((theme) => {
      const bytes = pkg.files.get(theme.path)
      expect(bytes).toBeDefined()
      const colors = parseThemeFile(bytes!)
      const unknown = Object.keys(colors).filter((key) => !THEME_COLORS.has(key))
      expect(unknown).toEqual([])
      return {
        plugin: pkg.manifest.id,
        pluginName: pkg.manifest.name,
        id: theme.id,
        title: theme.title,
        appearance: theme.appearance,
        colors,
      }
    })

    const read = readPluginThemes({
      themes: offered,
      chosen: {
        light: { plugin: pkg.manifest.id, theme: 'warm-paper' },
        dark: { plugin: pkg.manifest.id, theme: 'ink-night' },
      },
    })
    expect(read.themes).toHaveLength(2)
    expect(read.chosen.light).toEqual({ plugin: pkg.manifest.id, theme: 'warm-paper' })
    expect(read.chosen.dark).toEqual({ plugin: pkg.manifest.id, theme: 'ink-night' })
    for (let i = 0; i < offered.length; i += 1) {
      expect(Object.keys(read.themes[i]!.colors)).toEqual(
        expect.arrayContaining(Object.keys(offered[i]!.colors)),
      )
    }
  })
})
