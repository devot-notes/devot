# Starter Plugin

A minimal, fork-friendly Devot plugin targeting Plugin API 3.

It demonstrates four contribution points with zero build steps:

- **Command palette & Plugins menu** (`Insert ISO Timestamp`, `Upper Case Selection`): inserts the current UTC timestamp at the caret or upper-cases the selected text.
- **Slash menu** (`Insert ISO Timestamp`): runs directly from `/` in the editor.
- **Preview renderer** (`callout`): renders fenced ` ```callout ` blocks as Markdown blockquotes.

## Try it in Devot

1. Open **Settings > Plugins > Install from Folder** on Mac.
2. Select this folder (`plugins/examples/starter-plugin/`).
3. Review the requested permissions and click **Install**.

## Fork and customise

1. Copy this folder into your own repository (or scaffold a fresh one with `devot-plugin new <name>` from [`plugin-kit/`](../../../plugin-kit/README.md)).
2. Replace `id`, `name`, `description` and `author` in `devot-plugin.json`. Plugin IDs use lowercase dot- or hyphen-separated reverse-DNS identifiers (for example `com.yourname.my-plugin`) and cannot start with `devot.`.
3. Add `/// <reference types="@devot/plugin-kit" />` and `// @ts-check` at the top of `main.js` when working in a standalone repository with `@devot/plugin-kit` installed.
4. Validate and pack your plugin:

```sh
pnpm plugin-kit:build
node plugin-kit/dist/devot-plugin.js validate plugins/examples/starter-plugin
node plugin-kit/dist/devot-plugin.js pack plugins/examples/starter-plugin
```

See [`docs/plugins.md`](../../../docs/plugins.md) for the full plugin API and [`CONTRIBUTING.md`](../../../CONTRIBUTING.md) for how to share or submit your plugin.
