# Toolbar glass measurement · January 2027

## Scope and decision

Branch `codex/devot-glass-ab-202701` starts at devot-notes/devot main `941b3fae06701fbd4904b53f16d0c66efaa5ea28`. Implementation on GitHub `49c39694bbeb9c57906c23073621b29729d57997`, local `c1e8d58d3391c263b99000f712a0807ab8ae0725`, verified tree `036c483e051dca392dc3421ac39322fd1bb948ee`. The following commit adds only this handoff.

Keep the existing material in production. These measurements justify checking the toolbar on hardware. The spread and the incomplete shared-process run prevent attributing a product speedup. No application, release, lockfile, thresholds, default runner, editor or native changes. Independent of #1380. Resolve the dependency audit separately via #1377. Review against any local changes to glass-colour.spec.ts before integration.

## Reproduction on a synthetic profile

Use the project's Node and pnpm, frozen install and Playwright WebKit. The tests use in-memory fixtures. No user vault, credentials or model calls. Test-host symbols are placeholders and backup status is simulated. Keep screenshots for geometry checks only.

```sh
pnpm test:fast tests/policy/ci-config.test.ts tests/policy/glass-material.test.ts tests/policy/phone-glass.test.ts
DEVOT_UI_WORKERS=1 pnpm test:ui tests/ui/glass-colour.spec.ts tests/ui/glass-scroll-edge.spec.ts --project=webkit
pnpm test:ui:build
export DEVOT_UI_PREBUILT=1 DEVOT_UI_PROJECT=webkit
for i in 0 1 2 3; do
  pnpm test:ui --config tests/ui/glass-timing.config.ts --grep "toolbar diagnostic $i " || exit 1
done
# Same process, new page contexts, ABBA then BAAB
pnpm test:ui --config tests/ui/glass-timing.config.ts
```

- `tests/ui/glass-colour.spec.ts` checks both schemes, reduced motion, increased contrast, unchanged control bounds and no duplicate filter on history buttons.
- `tests/ui/glass-timing.config.ts` selects the opt-in diagnostic in a single worker using the existing server and WebKit project. The ordinary spec runner does not run this benchmark.
- `tests/ui/glass-timing.bench.ts` uses the existing longNote(200000) fixture (200,194 characters), mid-document insertion and watchKeys instrument, 30 keystrokes, then 80 animation intervals scrolling 20 CSS pixels per step out and back. It verifies the exact entire document and unchanged bounding boxes. Variant A is the current toolbar. Test-only B disables only toolbar backdrop filtering, retaining tint, rim, shadow, sidebar and page contents. Each GLASS_SAMPLE line includes raw data. Compare nearest ranks after sorting, using ceil(p × count).

## Linux headless observations

Default Desktop Safari viewport, reduced motion, same prebuilt UI. The sidebar covered 140,800 CSS square pixels and five toolbar filter boxes totaled 10,880 with no nested filter detected in this view. These are DOM bounds. They do not establish the compositor's raster area.

| Fresh WebKit processes in ABBA order | Editor work p50 / p95 ms | Key to frame callback p50 / p95 ms | Scroll interval p50 / p95 ms | Intervals over 33.33 ms | Intervals/s |
| ------------------------------------ | ------------------------ | ---------------------------------- | ---------------------------- | ----------------------- | ----------- |
| A, 60 keys and 160 intervals         | 13 / 40                  | 75 / 240                           | 78 / 242                     | 100%                    | 9.58        |
| B, 60 keys and 160 intervals         | 9 / 42                   | 38 / 137                           | 30 / 167                     | 34.4%                   | 21.42       |

This initial diagnostic used the same workload before extracting the opt-in config. In the first shared browser run A's frame p95 was 192 ms and B's two runs were 305 and 355 ms. The fourth trial (A) hit the unmodified 30 s timeout while scrolling. Four more did not run. Do not pool incomplete runs. A subsequent two-case config smoke check passed. A fresh-process BA check on the final benchmark also passed. Frame p95 B/A was 48/102 ms, peak child RSS 203176/202360 KiB, child CPU 12.32/11.52 seconds respectively. The latter two include test tooling via Linux getrusage(RUSAGE_CHILDREN), with maximum individual RSS and total CPU. No startup or native resource conclusion follows.

Frame callback time includes scheduling, and work can overlap frames. Host contention and process warm-up matter. The baseline fresh-process frame p95 alone ranged from 102 to 323 ms. A 60 Hz native target cannot be assessed here.

## Checks and hardware gates

- Formatting, lint, typecheck, 130 focused policy tests, all eight final WebKit colour cases and both existing scroll-edge cases passed. The initial separate spec exceeded the five unrecorded-spec limit. Moving the cases into the existing colour suite restored the policy without changing CI timings or limits. The original full fast run includes that pre-fix failure. Check the final PR's CI separately.
- Keep SwiftUI/UIKit GlassStyle and the existing AppKit path. Preserve the app.css solid fallback. Use one bounded effect per floating group. Avoid per-frame blur changes, SVG displacement, out-of-app sampling and changes to CodeMirror, caret, document contrast or the reading rail.
- On the designated Mac mini, repeat with identical OS, app, viewport, note, power state and inputs. Record cold and warm separately, swap order and capture input-to-present, hitches, RSS and CPU in Instruments. Check Reduce Transparency on the OS, Reduce Motion, contrast, CJK and IME, toolbar focus, palette, graph scrolling and overlays. None are certified by this proxy. Proposed gates include p95 at most 16.7 ms at 60 Hz and no more than 5% regression in p95, RSS, CPU or hitch rate, alongside all stricter existing budgets and zero correctness regressions.
