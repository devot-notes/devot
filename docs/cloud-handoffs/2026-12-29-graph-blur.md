# Cancel graph gestures when the window loses focus

## Why this belongs here

The graph plan in [docs/graph.md](../graph.md) requires pointer cancellation on window blur. This follows the graph work tracked in [#1](https://github.com/devot-notes/devot/issues/1) and shipped in [#1296](https://github.com/devot-notes/devot/pull/1296). The canvas already handled its own loss of element focus. A window losing focus can leave that element focused and the active press intact. Releasing the mouse then opens the note after the user has switched away.

Branch `codex/cloud-swarm-20261229-graph-blur` starts at `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d` (#1345). Latest main checked before submission was `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d`. Code commit `6d6d748a1c0cca457124b822fc64fc2195b38572` matches the tested local code tree `0f5c08815bdecad75bbf0eb311136f33d40eae71`. The documentation commit on top adds only `docs/cloud-handoffs/2026-12-29-graph-blur.md`. The PR names the final head. The original local code commit was `4dfe79bfd520e0155b0975bb67280e653e2a434f`.

## Change and regression

- `src/renderer/src/graph/GraphCanvas.tsx` registers a window blur listener for the canvas lifetime. It cancels the peek, clears the active gesture before releasing capture held by the canvas, resets the pointer affordance and schedules a redraw. The stable callback avoids tearing down the physics listener on every view change.
- `src/renderer/src/graph/GraphCanvas.test.tsx` checks a stale release, capture release and a second pointer whose click survives delayed capture loss from the first.
- `tests/ui/graph.spec.ts` creates a synthetic note, opens Graph View from the sidebar, folds Controls and presses the centered node. Dispatching window blur and releasing the real WebKit mouse must leave the graph open. A fresh click must open the note.

Before the fix, the component called the note opener once after blur. The WebKit failure snapshot showed the synthetic note editor in place of the canvas. After the fix, the complete Graph View spec passed with one worker, no retries and the same timeouts. The new scenario took 10.6 seconds. The production and UI test files were unchanged by the final component-only race assertion.

## Verification

Linux, Node 24.24.0, pnpm 12.10.1, Playwright 1.64.0 and WebKit 27.2. The UI used in-memory storage. There were no personal notes or external services.

- `pnpm format`, `pnpm lint` and `pnpm typecheck` passed, including all seven TypeScript projects. An initial lint failure identified three untyped test mocks. The corrected mocks passed the full check.
- `pnpm test:fast --maxWorkers=1 --retry=0 src/renderer/src/graph tests/core/graph.test.ts tests/core/graphRoute.test.ts` passed all 111 tests in 13 files. The six component tests in the earlier focused run overlap this count.
- `CI=1 pnpm exec vitest run --maxWorkers=1 --retry=0 tests/core/graph.bench.test.ts` passed all five graph benchmarks with no hosted-runner variables or budget overrides.
- `CI=1 DEVOT_UI_WORKERS=1 pnpm test:ui --project=webkit --workers=1 --retries=0 --reporter=list tests/ui/graph.spec.ts` built the test app and passed all five WebKit scenarios, including Global Graph and the inspector's local graph.
- This bounded run selected the affected fast suites. The complete unfiltered fast suite was not repeated locally. Keep the PR in draft pending CI and review.

## Review and integration

The changed files have no intersection with the earlier 21 cloud PRs. [#1366](https://github.com/devot-notes/devot/pull/1366) covers IME handling in graph search and route controls. The two changes can land independently. Check the current main before integration. If other changes touch the canvas, preserve the pointer ID checks and the effect cleanup and rerun the graph groups on the resulting tree. Do not replay both the local and published commits. No data migration or changes to #1310 are required.

An independent static review found no blocker and suggested the delayed capture-loss test. The review was internal. GitHub review and all required CI gates remain prerequisites for merging. The browser dispatched a synthetic window blur. A native macOS app switch and a trackpad gesture still need manual verification. Press a node, switch applications before release, return, and verify the note stayed closed and the next click works. Repeat during a pan and a dragged node. No native Apple acceptance is claimed.
