// `devot-plugin`: start a plugin or theme, check it by Devot's rules, and pack it for installing.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseManifest, type PluginManifest } from '../../src/core/plugins/manifest'
import { MANIFEST_FILE, PackageError, readPackage } from './package'
import { templateFiles, type TemplateKind } from './template'
import { zip } from './zip'

export interface Io {
  cwd: string
  out(line: string): void
  err(line: string): void
}

const USAGE = `Usage:
  devot-plugin new <folder> [--template plugin|theme] [--id <id>] [--name <name>]
  devot-plugin validate [folder]
  devot-plugin pack [folder] [--out <file.zip>]`

const TEMPLATES = new Set<TemplateKind>(['plugin', 'theme'])

function contributionSummary(manifest: PluginManifest): string[] {
  const c = manifest.contributes
  const parts: [string, number][] = [
    ['commands', c.commands.length],
    ['menus', c.menus.length],
    ['slashMenu', c.slashMenu.length],
    ['keymaps', c.keymaps.length],
    ['previewRenderers', c.previewRenderers.length],
    ['importFormats', c.importFormats.length],
    ['exportFormats', c.exportFormats.length],
    ['themes', c.themes.length],
  ]
  return parts.filter(([, count]) => count > 0).map(([label, count]) => `${count} ${label}`)
}

function submissionNotes(manifest: PluginManifest): string[] {
  const notes: string[] = []
  if (manifest.id.startsWith('com.example.')) {
    notes.push(`Note: replace placeholder id "${manifest.id}" before publishing.`)
  }
  if (!manifest.description.trim()) {
    notes.push('Note: add a short "description" in devot-plugin.json before submitting.')
  }
  const author = manifest.author?.trim() ?? ''
  if (!author || author === 'Your Name') {
    notes.push('Note: set "author" in devot-plugin.json before submitting.')
  }
  return notes
}

function options(args: string[]): { rest: string[]; flags: Map<string, string> } {
  const rest: string[] = []
  const flags = new Map<string, string>()
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    if (arg.startsWith('--')) {
      const value = args[i + 1]
      if (value === undefined) throw new PackageError('E_KIT_OPTION_VALUE_MISSING', arg)
      flags.set(arg.slice(2), value)
      i += 1
    } else rest.push(arg)
  }
  return { rest, flags }
}

const idFrom = (folder: string) =>
  `com.example.${
    basename(folder)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'plugin'
  }`

const titleFrom = (folder: string) =>
  basename(folder)
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ') || 'My Plugin'

/** Runs one command; the exit code. */
export function run(args: string[], io: Io): number {
  const [command, ...more] = args
  try {
    const { rest, flags } = options(more)
    const folder = resolve(io.cwd, rest[0] ?? '.')
    switch (command) {
      case 'new': {
        if (rest.length !== 1) break
        const template = (flags.get('template') ?? 'plugin') as TemplateKind
        if (!TEMPLATES.has(template)) {
          throw new PackageError('E_KIT_TEMPLATE_UNKNOWN', template)
        }
        if (existsSync(folder) && readdirSync(folder).length > 0) {
          throw new PackageError('E_KIT_FOLDER_NOT_EMPTY', folder)
        }
        const files = templateFiles(
          flags.get('id') ?? idFrom(folder),
          flags.get('name') ?? titleFrom(folder),
          template,
        )
        try {
          parseManifest(JSON.parse(files.get(MANIFEST_FILE)!))
        } catch (error) {
          const code =
            error instanceof Error && /^E_[A-Z0-9_]+$/.test(error.message)
              ? error.message
              : 'E_PLUGIN_MANIFEST_INVALID'
          throw new PackageError(code, MANIFEST_FILE)
        }
        mkdirSync(folder, { recursive: true })
        for (const [name, text] of files) {
          const dest = join(folder, name)
          mkdirSync(dirname(dest), { recursive: true })
          writeFileSync(dest, text)
        }
        readPackage(folder)
        io.out(`Made ${folder}`)
        return 0
      }
      case 'validate': {
        const { manifest, files } = readPackage(folder)
        io.out(
          `${manifest.id} ${manifest.version}: valid for plugin API ${manifest.apiVersion}, ${files.size} files`,
        )
        io.out(`Permissions: ${manifest.permissions.join(', ') || 'none'}`)
        const summary = contributionSummary(manifest)
        if (summary.length > 0) io.out(`Contributes: ${summary.join(', ')}`)
        for (const note of submissionNotes(manifest)) io.out(note)
        return 0
      }
      case 'pack': {
        const { manifest, files } = readPackage(folder)
        const out = resolve(io.cwd, flags.get('out') ?? `${manifest.id}-${manifest.version}.zip`)
        const archive = zip(files)
        writeFileSync(out, archive)
        const sha256 = createHash('sha256').update(archive).digest('hex')
        io.out(`Packed ${files.size} files into ${out}`)
        io.out(`SHA-256: ${sha256} (${archive.length} bytes)`)
        return 0
      }
    }
    io.err(USAGE)
    return 2
  } catch (error) {
    if (!(error instanceof PackageError)) throw error
    io.err(error.message)
    return 1
  }
}
