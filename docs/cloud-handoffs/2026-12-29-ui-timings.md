# Preserve UI shard measurements, 29 December 2026

## Scope

Merge subset reports with existing measurements and use the committed baseline to fill missing tests when a cached plan is sparse. A single measured spec used to collapse the next full test plan into one WebKit shard.

Related work includes #1132.

## Source and review order

The review branch `codex/cloud-swarm-20261229-ui-timings` starts at `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d`, the main commit checked before publication. Its original offline checkpoint is `09d5ea3e747d158b8e36f287f6ec8a611ce434d0`. The PR consolidates the code and tests from that checkpoint with this handoff. The PR head identifies the published snapshot. The IDs below identify the offline source commits, oldest first.

```text
13724e3c5225b8b0b4aee6ed284be7452d3f9cef fix(ci): preserve UI shard timings across targeted queue runs
83f0e67abc51b9f3baad9299ca1e9610a47aeafd docs(ci): record UI shard recovery and replay evidence
542b549fb17cba1fd7cafc3edbb144582e4a33d2 fix(ci): fill gaps when planning from a partial UI cache
09d5ea3e747d158b8e36f287f6ec8a611ce434d0 docs(ci): record planner recovery before the next cache write
```

Review cache preservation and complete-plan fallbacks separately. The timing figures are shard predictions, not measured CI wall time.

## Verification

[#1132](https://github.com/devot-notes/devot/issues/1132). Keep measurements for untouched tests when the queue reports a subset. Eighty-three focused tests passed. In a replay of the actual CLI, a one-sample report previously collapsed the next full 185-file plan to one WebKit shard plus CSP. The fix recovered the original 14 WebKit shards plus CSP. Peak assigned work returned from 8,666,570 to 633,695 ms. These are planner estimates. The planner itself now recovers the same matrix from either an empty or a single-entry restore before the next writer runs, without writing to the cache. Hosted wall time remains unmeasured.

Run the focused checks from a clean checkout, then run the full `pnpm test:fast` suite and the applicable repository gates before merging.

```sh
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test:fast tests/scripts/ui-timings.test.ts --maxWorkers=1
```

## Published paths

```text
docs/cloud-handoffs/2026-12-29-ui-timings.md
scripts/ci/durations.ts
scripts/ci/ui-plan.ts
scripts/ci/ui-timings.ts
tests/scripts/ui-timings.test.ts
```
