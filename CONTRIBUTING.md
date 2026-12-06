# Contributing to Devot

Thank you for contributing to Devot. Whether you are fixing a bug, improving documentation, or building a plugin or theme, this guide covers the workflow and checks.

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

## Building a plugin or theme

Devot plugins run in a sandbox on Mac and can add commands, menu items, slash menu entries, keymaps, preview renderers, import/export formats and color themes. See [`docs/plugins.md`](docs/plugins.md) for the full API and security model.

### Start from a template

Fork or copy one of the working starter templates in this repository:

- **Plugin starter:** [`plugins/examples/starter-plugin/`](plugins/examples/starter-plugin/README.md) (commands, Plugins menu, slash menu and a fenced-block preview renderer).
- **Theme starter:** [`plugins/examples/starter-theme/`](plugins/examples/starter-theme/README.md) (light `Warm Paper` and dark `Ink Night` color palettes).

You can also scaffold a new plugin with the CLI in [`plugin-kit/`](plugin-kit/README.md) (`devot-plugin new <folder>`).

### Validate, pack and test locally

Build the plugin kit once, then validate and pack your folder against Devot's own manifest and package rules:

```sh
pnpm plugin-kit:build
node plugin-kit/dist/devot-plugin.js validate path/to/your-plugin
node plugin-kit/dist/devot-plugin.js pack path/to/your-plugin
```

To test on Mac:

1. Open **Settings > Plugins > Install from Folder** (or **Install from Archive** with the generated `.zip`).
2. Review the requested permissions and click **Install**.
3. For themes, open **Settings > Appearance** and verify both light and dark appearances.

### Package checklist

- **Plugin ID:** lowercase reverse-DNS (`com.yourname.my-plugin`), at most 64 characters, not `devot` and not starting with `devot.`.
- **Manifest (`devot-plugin.json`):** set `"apiVersion": 3`, semantic `"version"` (`major.minor.patch`), `"main"` pointing to a `.js` file in the package, and only the minimal `"permissions"` your plugin uses.
- **Limits:** at most 256 files, 5 MiB per file, 20 MiB total, 64 KiB manifest, max directory depth 8, no symlinks, no hidden files, and no network access.
- **Themes:** JSON files with `{ "colors": { "<token>": "#rrggbb" } }` (at most 64 KiB and 2,048 colors). Devot keeps its own colors for icons, tags, statuses, destructive actions and primary buttons, and automatically raises text/selection colors that fall below its contrast floor.

## Submitting a plugin or theme

### Share directly

Publish your plugin or theme in your own GitHub repository and attach the packed `.zip` from `devot-plugin pack` to a GitHub Release. Anyone using Devot on Mac can install it via **Settings > Plugins > Install from Archive**.

### Submit for Official Plugins

To propose a plugin or theme for **Settings > Plugins > Official Plugins** (served from `devot.online`), open an issue in [GitHub Issues](https://github.com/devot-notes/devot/issues) or email `hello@devot.online` with:

- Public repository URL and open-source license
- Plugin ID, version and a short description
- Requested permissions and why each is needed
- Confirmation that `devot-plugin validate` passes and you tested it in Devot on Mac (include light and dark screenshots for themes)
