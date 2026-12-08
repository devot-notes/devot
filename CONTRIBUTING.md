# Contributing to Devot

Thank you for contributing to Devot! Whether you are fixing a bug, improving documentation, building a plugin, or sharing your favorite color theme, we welcome contributions of all sizes.

Community plugins and themes are one of the best ways to help shape Devot — if there is a workflow command, preview renderer, import/export format, or color palette you love, we encourage you to build and share it with everyone.

## Contributing code

1. Fork [devot-notes/devot](https://github.com/devot-notes/devot) and create a branch from `main`.
2. Read [`CLAUDE.md`](CLAUDE.md) for codebase rules (test-first workflow, real SQLite in tests, design tokens, English-only outside `src/renderer/src/i18n/zh-Hans/`) and [`docs/development.md`](docs/development.md) for local setup.
3. Run checks before pushing:

```sh
pnpm format && pnpm lint && pnpm typecheck && pnpm test:fast
```

On macOS, run `pnpm check` to run the full CI suite including Rust and UI tests.

4. Open a pull request against `main` with a Conventional Commits title (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`). Direct pushes to `main` are blocked by the `pre-push` hook.

For security issues, follow [`SECURITY.md`](SECURITY.md) instead of opening a public issue or pull request.

## Contributing a plugin or theme

Devot plugins run in a sandbox on Mac and can contribute commands, Plugins menu items, slash menu entries, keymaps, preview renderers, import/export formats and color themes.
Themes are lightweight plugins with the `themes` permission and require no custom JavaScript — if you have a favorite light or dark palette, you can package and share it in minutes.
See [`docs/plugins.md`](docs/plugins.md) for the full API, contribution points and security model.

### 1. Start from a template or scaffold with the CLI

Scaffold a new project with the CLI in [`plugin-kit/`](plugin-kit/README.md):

```sh
pnpm plugin-kit:build
node plugin-kit/dist/devot-plugin.js new my-plugin --id com.yourname.my-plugin
node plugin-kit/dist/devot-plugin.js new my-theme --template theme --id com.yourname.my-theme
```

Or fork/copy one of the working starter templates in this repository:

- **Plugin starter:** [`plugins/examples/starter-plugin/`](plugins/examples/starter-plugin/README.md) (commands, Plugins menu, slash menu and a fenced-block preview renderer).
- **Theme starter:** [`plugins/examples/starter-theme/`](plugins/examples/starter-theme/README.md) (light `Warm Paper` and dark `Ink Night` color palettes).

### 2. Build and customise

- **Plugins:** write your entry script against the types in [`plugin-kit/`](plugin-kit/README.md) (`/// <reference types="@devot/plugin-kit" />` and `// @ts-check`), declaring only the permissions your plugin actually uses in `devot-plugin.json`.
- **Themes:** define one or more JSON files under `contributes.themes` mapping `--color-*` token names (without the `--color-` prefix) to `#rrggbb` or `#rrggbbaa` hex colors.
  See `src/renderer/src/theme/pluginThemes.ts` and `design/tokens/themes/` for the full list of overridable color tokens.
  Devot keeps its own colors for icons, tags, statuses, destructive actions and primary buttons so UI semantics stay consistent, and automatically raises text and selection contrast where needed.

### 3. Validate, pack and test locally

Validate and pack your folder against Devot's own manifest, theme and package rules:

```sh
pnpm plugin-kit:build
node plugin-kit/dist/devot-plugin.js validate path/to/your-plugin
node plugin-kit/dist/devot-plugin.js pack path/to/your-plugin
```

`validate` checks your manifest, package limits and theme files, prints a contribution summary, and flags missing submission metadata (such as a `com.example.*` placeholder ID, empty `description` or missing `author`).
`pack` writes a deterministic `.zip` archive and prints its `SHA-256` digest and byte size for your release notes and catalog submission.

To test on Mac:

1. Open **Settings > Plugins > Install from Folder** (or **Install from Archive** with the `.zip` from `devot-plugin pack`).
2. Review the requested permissions and click **Install**.
3. For plugins, exercise every command, menu item, slash menu entry, preview renderer or import/export format.
4. For themes, open **Settings > Appearance** and verify both Light and Dark appearances across the sidebar, note list, editor, code blocks and preview.

### 4. Package checklist

Before sharing or submitting, verify:

- **Plugin ID:** lowercase reverse-DNS (`com.yourname.my-plugin`), at most 64 characters, not `devot`, not starting with `devot.`, and not a `com.example.*` placeholder.
- **Manifest (`devot-plugin.json`):** `"apiVersion": 3`, semantic `"version"` (`major.minor.patch`), `"description"`, `"author"`, `"main"` pointing to a `.js` file in the package, and only the minimal `"permissions"` your plugin uses.
- **Limits:** at most 256 files, 5 MiB per file, 20 MiB total, 64 KiB manifest, max directory depth 8, no symlinks, no hidden files, and no network access or telemetry.
- **Themes:** JSON files with `{ "colors": { "<token>": "#rrggbb" } }` (at most 64 KiB and 2,048 colors), ideally providing both light and dark variants or clearly stating the supported appearance.
- **License & attribution:** a public repository with an open-source license and clear attribution for any third-party color palette or library.

### 5. Share or submit for Official Plugins

#### Share directly

Publish your plugin or theme in your own GitHub repository and attach the packed `.zip` from `devot-plugin pack` to a GitHub Release.
Anyone using Devot on Mac can install it immediately via **Settings > Plugins > Install from Archive**.

#### Submit for Official Plugins

To list your plugin or theme in **Settings > Plugins > Official Plugins** (served from `devot.online/plugins/index.json`):

1. Publish a GitHub Release containing the `.zip` built by `devot-plugin pack`, and copy the `SHA-256` and byte size it printed.
2. Open a [Plugin or theme submission](https://github.com/devot-notes/devot/issues/new?template=plugin_theme_submission.yml) issue (or email `hello@devot.online`) with your repository URL, license, plugin ID, version, archive URL, byte size, SHA-256, permission justifications and screenshots (light and dark for themes).

#### Review, publishing and updates

- **Review:** maintainers verify `devot-plugin validate`, inspect permissions and sandbox behaviour, check license and attribution, test the packed `.zip` in Devot on Mac, and check light/dark legibility for themes.
- **Publishing:** once accepted, the verified archive is published to the official catalog (`devot.online/plugins/index.json`) with its exact byte size and SHA-256 so Devot users can install and update it directly from **Settings > Plugins > Official Plugins** (or via `devot://plugin/<id>`).
- **Updating a published listing:** bump `"version"` in `devot-plugin.json`, re-run `devot-plugin validate` and `devot-plugin pack`, publish a new GitHub Release, and submit an update through the [Plugin or theme submission](https://github.com/devot-notes/devot/issues/new?template=plugin_theme_submission.yml) form with the new version, archive URL, byte size and SHA-256.

#### Have an idea or need a new API?

If you want to suggest a plugin, a favorite theme, or a new plugin API capability without building it yet, open a [Plugin or theme idea](https://github.com/devot-notes/devot/issues/new?template=plugin_theme_idea.yml) issue.
