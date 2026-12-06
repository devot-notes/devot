# Starter Theme

A minimal, fork-friendly Devot theme plugin providing both a light palette (`Warm Paper`) and a dark palette (`Ink Night`).

## Try it in Devot

1. Open **Settings > Plugins > Install from Folder** on Mac.
2. Select this folder (`plugins/examples/starter-theme/`).
3. Approve the `themes` permission and click **Install**.
4. Open **Settings > Appearance** to pick **Warm Paper** (Light) or **Ink Night** (Dark) beside the built-in themes.

## How theme files work

- Each theme is a JSON file with a `colors` map of `--color-*` token names (without the `--color-` prefix) to `#rrggbb` or `#rrggbbaa` hex values.
- Devot preserves its own colors for icons, tags, statuses, destructive actions and primary buttons (`status-*`, `icon-tile-*`, `tag-*`, `phone-status-tile-*`, `phone-action-*`, `*destructive*`, `accent-fill`, `accent-hover`, `accent-on-fill`, `focus-ring`, `switch-handle`, `phone-on-action`) so UI semantics stay consistent under every theme.
- Text and selection colors below Devot's contrast floor are automatically adjusted while keeping their hue.
- See `src/renderer/src/theme/pluginThemes.ts` and `design/tokens/themes/` for the full set of overridable color tokens.

## Fork and customise

1. Copy this folder into your own repository.
2. Replace `id`, `name`, `description` and `author` in `devot-plugin.json`.
3. Edit `themes/warm-paper.json` and `themes/ink-night.json` (or add more themes under `contributes.themes`).
4. Validate and pack your theme:

```sh
pnpm plugin-kit:build
node plugin-kit/dist/devot-plugin.js validate plugins/examples/starter-theme
node plugin-kit/dist/devot-plugin.js pack plugins/examples/starter-theme
```

See [`docs/plugins.md`](../../../docs/plugins.md) for theme rules and [`CONTRIBUTING.md`](../../../CONTRIBUTING.md) for how to share or submit your theme.
