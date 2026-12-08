// The files `devot-plugin new` writes: a plugin or theme starter, ready to install.
import { PLUGIN_API_VERSION } from '../../src/core/plugins/manifest'
import { MANIFEST_FILE } from './package'

export type TemplateKind = 'plugin' | 'theme'

const THEME_TITLE_MAX = 60
const themeTitle = (name: string, variant: 'Light' | 'Dark') => {
  const full = `${name} ${variant}`
  return [...full].length <= THEME_TITLE_MAX ? full : variant
}

const LIGHT_THEME = {
  colors: {
    'surface-sidebar-opaque': '#f2eee6',
    'surface-list': '#f7f4ec',
    'surface-editor': '#fcfaf5',
    'surface-window': '#fcfaf5',
    'surface-popover': '#fcfaf5',
    'surface-float-bar': '#fcfaf5',
    'ink-text': '#1f1d1a',
    'ink-line': '#2d2a26',
    'text-primary': '#26231f',
    'text-secondary': '#5c574f',
    'text-tertiary': '#6e685f',
    'text-editor': '#23201c',
    'text-selected': '#171512',
    'accent-text': '#2c5f8a',
    'accent-selection': '#dce8f5',
    'accent-selection-inactive': '#eaeef2',
    'editor-caret': '#2c5f8a',
    'editor-quote-bar': '#b8afa0',
    'code-block-bg': '#f3efe6',
    'code-block-border': '#e2dcd0',
    'code-header-bg': '#ebe6dc',
    'code-line-number': '#7a746a',
    'quote-bar': '#c5bcb0',
    'syntax-keyword': '#7a3e9d',
    'syntax-function': '#1f618d',
    'syntax-string': '#2e6f40',
    'syntax-heading': '#1e6060',
    'syntax-link': '#2c5f8a',
    'syntax-comment': '#6e685f',
  },
}

const DARK_THEME = {
  colors: {
    'surface-sidebar-opaque': '#181a1f',
    'surface-list': '#1d2026',
    'surface-editor': '#21252c',
    'surface-window': '#21252c',
    'surface-popover': '#262b33',
    'surface-float-bar': '#262b33',
    'ink-text': '#eef0f4',
    'ink-line': '#d8dce4',
    'text-primary': '#e4e7ee',
    'text-secondary': '#a9b1be',
    'text-tertiary': '#8c95a4',
    'text-editor': '#e6e9ef',
    'text-selected': '#ffffff',
    'accent-text': '#7cb3e6',
    'accent-selection': '#2f4358',
    'accent-selection-inactive': '#293440',
    'editor-caret': '#7cb3e6',
    'editor-quote-bar': '#4a5363',
    'code-block-bg': '#1a1d23',
    'code-block-border': '#303642',
    'code-header-bg': '#242933',
    'code-line-number': '#7c8594',
    'quote-bar': '#444d5c',
    'syntax-keyword': '#c694e8',
    'syntax-function': '#7cb3e6',
    'syntax-string': '#8cc89c',
    'syntax-heading': '#76c7c0',
    'syntax-link': '#7cb3e6',
    'syntax-comment': '#848d9c',
  },
}

function packageJson(id: string): string {
  const pkg = {
    name: id.replaceAll('.', '-'),
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: { validate: 'devot-plugin validate', pack: 'devot-plugin pack' },
    devDependencies: { '@devot/plugin-kit': '^0.1.0' },
  }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

export function templateFiles(
  id: string,
  name: string,
  kind: TemplateKind = 'plugin',
): Map<string, string> {
  if (kind === 'theme') {
    const manifest = {
      id,
      name,
      version: '0.1.0',
      apiVersion: PLUGIN_API_VERSION,
      description: '',
      author: '',
      main: 'main.js',
      permissions: ['themes'],
      contributes: {
        themes: [
          {
            id: 'light',
            title: themeTitle(name, 'Light'),
            appearance: 'light',
            path: 'themes/light.json',
          },
          {
            id: 'dark',
            title: themeTitle(name, 'Dark'),
            appearance: 'dark',
            path: 'themes/dark.json',
          },
        ],
      },
    }
    const readme = `# ${name}

A color theme plugin for Devot with light and dark palettes.

1. Edit \`themes/light.json\` and \`themes/dark.json\`, then set your \`id\`, \`description\` and \`author\` in \`devot-plugin.json\`.
2. Run \`npm run validate\` to check the manifest and theme files by Devot's own rules.
3. Run \`npm run pack\` to build the \`.zip\` archive and print its byte size and SHA-256.
4. Install it on Mac in **Settings > Plugins > Install from Folder** (or **Install from Archive**), then pick it in **Settings > Appearance**.
`
    return new Map([
      [MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`],
      [
        'main.js',
        '// Theme-only plugin; Devot reads the palettes declared in devot-plugin.json.\n',
      ],
      ['themes/light.json', `${JSON.stringify(LIGHT_THEME, null, 2)}\n`],
      ['themes/dark.json', `${JSON.stringify(DARK_THEME, null, 2)}\n`],
      ['package.json', packageJson(id)],
      ['README.md', readme],
    ])
  }

  const manifest = {
    id,
    name,
    version: '0.1.0',
    apiVersion: PLUGIN_API_VERSION,
    description: '',
    main: 'main.js',
    permissions: ['note.read', 'note.edit', 'commands'],
    contributes: {
      commands: [{ id: 'upper-case', title: 'Upper Case Selection' }],
      slashMenu: [{ command: 'upper-case' }],
    },
  }
  const main = `// @ts-check
/// <reference types="@devot/plugin-kit" />

devot.commands.handle('upper-case', async () => {
  const selection = await devot.note.selection()
  await devot.note.insert(selection.text.toUpperCase(), { replacing: selection.text })
})
`
  const readme = `# ${name}

Select some text in a note and run Upper Case Selection from the Command Palette or the slash menu.

- \`npm run validate\` checks the manifest by Devot's own rules.
- \`npm run pack\` writes the \`.zip\` to install in Settings, Plugins.
`
  return new Map([
    [MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`],
    ['main.js', main],
    ['package.json', packageJson(id)],
    ['README.md', readme],
  ])
}
