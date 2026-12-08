# Devot plugin kit

Types for the `devot` global a plugin runs with, and the `devot-plugin` command.

```sh
devot-plugin new word-tools                    # a plugin with one command, ready to install
devot-plugin new my-theme --template theme     # a light + dark theme plugin, ready to edit
devot-plugin validate word-tools               # the manifest and files, by Devot's own rules
devot-plugin pack word-tools                   # com.example.word-tools-0.1.0.zip + byte size & SHA-256
```

In a plugin's script, `/// <reference types="@devot/plugin-kit" />` and `// @ts-check` give the editor the API's types.
The types and CLI target Plugin API 3, including multi-note import results with HTML, tags, dates, base64 image attachments and diagnostic codes, and an import format's `maxFileBytes` up to 100 MiB.
See [the import protocol and limits](../docs/plugins.md) before implementing a converter.
The kit's private package version (`0.1.0`) is independent of the manifest's `apiVersion`; new projects select the app's newest API through `PLUGIN_API_VERSION`.
`DevotManifest` types `devot-plugin.json`.

The command is built from Devot's sources (`pnpm plugin-kit:build` in the Devot repository), so it checks a manifest exactly as the app does: `src/core/plugins/manifest.ts` and the package limits of `src-tauri/src/plugins/package.rs`.
`validate` also prints a contribution summary and pre-submission reminders (such as replacing a `com.example.*` ID or filling in `description` and `author`), and `pack` prints the archive's SHA-256 and byte size for GitHub Releases and Official Plugins submissions.
Working starter templates live in [`plugins/examples/starter-plugin/`](../plugins/examples/starter-plugin/README.md) and [`plugins/examples/starter-theme/`](../plugins/examples/starter-theme/README.md).
The plugin API itself is described in [`docs/plugins.md`](../docs/plugins.md), and the full contribution and submission workflow is in [`CONTRIBUTING.md`](../CONTRIBUTING.md).
