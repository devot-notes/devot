# Preview reading column, 29 December 2026

## Scope and code

The reported problem was the change in alignment between a note's title, the change notice, its text, a technical table and a diagram. The request came from a visual review. This branch does not close a tracking issue. Keep [#721](https://github.com/devot-notes/devot/issues/721) and the separate Split performance investigation [#1331](https://github.com/devot-notes/devot/issues/1331) open.

- Branch `codex/cloud-swarm-20261229-reading-column` started at `d3711f196c9391143c10d7dd6f47987c6eb5998f` ([#1349](https://github.com/devot-notes/devot/pull/1349)). GitHub still reported that main at 09:04 UTC.
- Code and tests are in `1252110cb264ecf63770a2600bc2125ff38c1daf`, tree `3d95fb5e514b13a5d1fd95371eb575b6658034a6`. The following commit adds only `docs/cloud-handoffs/2026-12-29-reading-column.md`. Resolve its exact ID with `git rev-parse codex/cloud-swarm-20261229-reading-column`.
- No existing PR or local working copy was modified. The coordinator owns publication and PR review.

In single-pane Preview, the current reading width governs the title, metadata, review notice, paragraphs, separators, code, tables and diagrams. A short table still starts on the text edge at its natural width. Three-column reference tables with inline code share the reading width, reserving space for short labels and allowing a path to wrap. A table that genuinely overflows can scroll within its own bounds. When the pane has extra space the first header offers **Expand Table** and **Restore Table Width**. The choice stays local to the mounted table. It changes neither the Markdown nor the stored reading preference. Split keeps its existing layout, and the diagram viewer retains its own zoom.

## Changed paths

- `src/renderer/src/preview/content.css` limits automatic expansion to Split and applies the selected table's expanded state.
- `src/renderer/src/preview/reading.css` and `src/renderer/src/preview/PreviewFrame.tsx` isolate the live page's styles from the export stylesheet.
- `src/renderer/src/preview/targets.ts`, `src/renderer/src/preview/PreviewBody.tsx` and `src/renderer/src/preview/TableWidths.tsx` reuse the existing width measurements and add controls through the preview's UI portal convention.
- `src/renderer/src/preview/targets.test.ts`, `tests/ui/note-area.spec.ts` and `tests/ui/authorship.spec.ts` cover control availability, keyboard interaction, geometry and review navigation.
- `src/renderer/src/i18n/en/editor.ts`, `src/renderer/src/i18n/zh-Hans/editor.ts`, `src/renderer/src/i18n/en/settings.ts` and `src/renderer/src/i18n/zh-Hans/settings.ts` contain the button labels and the updated reading width hint.
- `src-tauri/apple/DevotScreens/Sources/DevotScreens/Generated/Localizable.xcstrings` and `src-tauri/apple/DevotScreens/Sources/DevotScreens/Generated/Strings.swift` were regenerated for the two button labels.

## Verification

The initial 1,920 px WebKit fixture put the technical table 170 px outside the text edge. The initial DOM test found no header available to mount a control. A separate capture exposed a 14.91 px shortfall on the right of a three-column table. The final measurements include the last cell's actual edge, so an empty border would not hide that error.

Run on Linux with Node 24, pnpm 12.10.1 and Playwright WebKit, using the repository's in-memory UI test build. No time limits, performance scales or retry policies were relaxed.

```sh
pnpm i18n:apple
pnpm i18n:apple:check
pnpm exec tsc --noEmit -p tsconfig.web.json
pnpm exec tsc --noEmit -p tsconfig.ui.json
pnpm test:fast --maxWorkers=1 src/renderer/src/preview/targets.test.ts src/renderer/src/preview/dom.test.ts src/renderer/src/i18n/i18n.test.ts tests/policy/glass-tables.test.ts tests/policy/no-cjk.test.ts tests/policy/phone-catalog-keys.test.ts tests/tokens/note-type.test.ts
pnpm test:ui:build
DEVOT_UI_PREBUILT=1 DEVOT_UI_WORKERS=1 DEVOT_UI_PROJECT=webkit pnpm test:ui tests/ui/note-area.spec.ts tests/ui/authorship.spec.ts tests/ui/glass-tables.spec.ts tests/ui/focus.spec.ts --retries=0 --reporter=list -g 'Preview aligns|Preview protects|Review Changes from Preview reviews|reading width follows|a 30-column table|in focus mode with Split'
```

All 70 selected fast tests across seven files passed. Web and UI type checks, scoped formatting and lint, generated catalog checks and `git diff --check` passed. The web type check preceded extraction of the static stylesheet import. The UI type check includes the final authorship assertions. The six-case WebKit command passed five cases. The note alignment case reached the final **Edit** click after the geometry, keyboard, restore and SVG assertions. It hit the original 30 s timeout there. Its trace logged 5.84 s for **New Note**, 3.52 s for the title expectation and 3.64 s to click the note body. The one-minute host load was above 16 at inspection. This does not establish the cause. The unchanged test had completed on the first build in 22.2 s. The same final build passed the isolated case in 27.5 s with the same 30 s limit, a single WebKit worker and zero retries. Select it with `-g 'Preview aligns'` in the above UI command. Preserve the grouped failure when assessing the branch and repeat the combined checks on a quiet runner before merge.

A separate Playwright capture seeded an offline note with one synthetic edit, four Chinese module labels, descriptions and paths in inline code, a divider and a Mermaid flowchart. It opened the note through the list, selected Preview and checked both widths after rendering the diagram. The captures use Lucide through the app's icon preference. The test shell mocks platform symbols.

| Window      | Left edge | Reading width | First data cell width | Last cell right edge | Preview horizontal overflow |
| ----------- | --------: | ------------: | --------------------: | -------------------: | --------------------------: |
| 1810 × 1120 |       783 |           760 |                    94 |              1543.02 |                           0 |
| 960 × 1120  |       332 |           596 |                    94 |               928.02 |                           0 |

The title, metadata, review notice, first paragraph, table, rule, diagram and SVG shared the left edge and width in each capture. Measurements are CSS pixels. The clipped evidence files are `reading-column-wide.png` and `reading-column-narrow.png`. Neither the temporary fixture nor screenshots are in the product tree.

## Integration and remaining checks

Review this branch independently. Compare the current upstream PreviewBody and targets logic before applying the code commit and then the handoff. Preserve any newer rendering and scroll work, particularly in [#1364](https://github.com/devot-notes/devot/pull/1364). When other branches also change localization, reconcile the source catalogs first and regenerate with `pnpm i18n:apple`. Keep unrelated generated changes out of this branch.

The coordinator should run the repository-wide format, lint, type and fast checks on the combined tree before merging. This lane ran focused checks only. Hosted CI, a native Mac window, iPhone, changes with the outline or a reference pane open, and physical trackpad behavior remain unverified. No deployment, production service or paid API was used.
