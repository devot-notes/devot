# Graph routes and pending edits, 29 December 2026

## Scope

[Phase 2](https://github.com/devot-notes/devot/issues/1) shipped backlinks and graph navigation through [#908](https://github.com/devot-notes/devot/issues/908). This is a correctness follow-up to the [Search beyond the canvas contract](../graph.md#following-the-evidence). A deleted step must not remain in a route, and a failed local save cannot establish that two notes are disconnected.

The branch `codex/cloud-swarm-20261229-graph-route` started at main `d3711f196c9391143c10d7dd6f47987c6eb5998f` after #1349. The local implementation and regressions are in `d3cf328040f26455ee40172a11959700f0916d9d`. The published snapshot combines that code with this handoff. The PR identifies the published head. No dependency on the graph gesture or composition PRs. No files shared with the 22 open PRs at initial inspection.

- `src/core/notes/links.ts` shares the existing save and rejection handling between fresh graph snapshots and route reads. The worker waits for all writable notes because an intermediate note can change the path. A failed save propagates the original error. Cached layout reads and the route algorithm are unchanged.
- `tests/core/graph.test.ts` edits an intermediate note through Yjs with a real disposable SQLite adapter and checks a two-step directed route before and after removing the second link. A long autosave delay in the fixture keeps the edit pending without a sleep. A separate write failure checks that the route rejects with the disk error.
- `docs/cloud-handoffs/2026-12-29-graph-route.md` records the reproduction and acceptance boundaries.

## Reproduction

Use Node 24 and pnpm 12.10.1. On a fresh disposable worktree at the starting base, apply only the test file from the PR. Before the fix, the first search returned zero edges instead of two and the second returned an empty uncapped graph despite a failed write. Both assertions failed. With the correction, both passed. No timeout, retry or performance limit was increased.

```sh
pnpm install --frozen-lockfile --ignore-scripts
CI=1 pnpm test:fast --maxWorkers=1 --retry=0 tests/core/graph.test.ts -t 'searches beyond the canvas|rejects linkGraph'
CI=1 pnpm test:fast --maxWorkers=1 --retry=0 tests/core/graph.test.ts tests/core/graphRoute.test.ts tests/core/graph-link.test.ts tests/core/graph-repair.test.ts tests/core/graph-window.test.ts src/renderer/src/graph
pnpm format:check && pnpm lint && pnpm typecheck
```

The focused run passed 142 tests in 16 files. The repository format check, lint and all seven TypeScript projects passed. A separate read-only reviewer found no blocking issues. This was a static review, with no formal GitHub approval.

## Entry point and performance

Using the UI test bundle in Linux WebKit, a private smoke script seeded three synthetic Yjs notes with two directed links. Through Graph View, Shortest link path, Search beyond the canvas and Follow arrows, it selected Origin and Destination, verified the ordered list Origin, Bridge, Destination and then used Swap ends. The reverse direction displayed no connecting path. This passed in 24.0 seconds with a single worker and zero retries. SQLite coverage above establishes the pending-write behavior. This browser check only establishes the visible saved-note route flow.

A separate smoke attempt that created all three notes through the editor exceeded the original 30-second limit while selecting the start field. Of the four unmodified cases in the graph UI spec, three passed. The permanent Graph View scenario exceeded 30 seconds at the Orphan notes control before exercising route search. The temporary smoke scripts are in the private evidence package only. Neither the existing UI test nor its timeout changed.

The graph benchmark first reported three passes and two skips under local load protection. With CI enforcement and the original unscaled limits, four passed and the 1,500-note initial layout took 451.66 ms against 400 ms. This benchmark calls the unchanged in-memory layout directly. The fresh snapshot benchmark, which does call the affected note service, took 30.5 ms against 70 ms. See the evidence package for the full report.

```sh
unset GITHUB_ACTIONS RUNNER_OS DEVOT_BUDGET_SCALE GITHUB_STEP_SUMMARY
CI=1 pnpm exec vitest run tests/core/graph.bench.test.ts --maxWorkers=1 --retry=0 --reporter=verbose --reporter=./tests/support/budget-report.ts
pnpm test:ui --project=webkit --workers=1 --retries=0 tests/ui/graph.spec.ts
```

## Control and handoff

A separate clean worktree on unchanged main also hit the same 30-second WebKit limit in the permanent Graph View test, at Unresolved links. The control layout benchmark measured 253 ms. The layout implementation (blob aa9c6c5535bbc8d52a007151ef288642adf0b9d3) and benchmark (blob c4c8b5105d5f77729b6166552baba58131c67c70) were identical in both builds. Load averages exceeded the nine available logical CPUs. These samples cannot establish a cause for the timing difference or override the branch failure.

Main was still `d3711f196c9391143c10d7dd6f47987c6eb5998f` at 06:41 UTC. No other cloud branch is required. Keep the PR in draft. The complete fast suite was not repeated in this bounded pass. Before promotion, check the entire fast suite and repository CI including the UI and performance failures above. Verify the live base and current open PRs for intersecting edits, especially any changes to graph reads or note saving. Recheck both additions and removals after integration. A write failure in any writable note can prevent a route from being displayed, matching the fresh graph snapshot policy. The read does not freeze concurrent edits or flush another device. Linux checks did not exercise native Apple storage, macOS or iPhone. No release or external services were invoked by the tests.
