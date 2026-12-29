# Candidate lookup, 29 December 2026

## Scope

Stop looking up older runs once all required artifacts for a matching commit and workflow have been found. An error from a stale run must not discard a usable match.

Related work includes #1132, #1137.

## Source and review order

The review branch `codex/cloud-swarm-20261229-candidate` starts at `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d`, the main commit checked before publication. Its original offline checkpoint is `ed9dba605345c19fa8c102c25049c3a6be50d226`. The PR consolidates the code and tests from that checkpoint with this handoff. The PR head identifies the published snapshot. The IDs below identify the offline source commits, oldest first.

```text
d67fd90579fe42873bb6edfe4b2bc1e179e8d9e6 fix(release): stop looking up runs after the first usable candidate
ed9dba605345c19fa8c102c25049c3a6be50d226 docs(release): hand off the candidate lookup regression
```

No signing, publishing or live workflow dispatch. Artifact expiration after lookup is still possible.

## Verification

[#1132](https://github.com/devot-notes/devot/issues/1132) and [#1137](https://github.com/devot-notes/devot/issues/1137). Stop reading artifacts after finding a usable candidate. A stale older run had discarded an already valid match. Both release and App Store CLI cases reproduced the failure offline. The 40 candidate and policy checks and four CLI replays passed. No release, signing, artifact download or live Actions request was made for this test.

Run the focused checks from a clean checkout, then run the full `pnpm test:fast` suite and the applicable repository gates before merging.

```sh
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test:fast tests/scripts/release-candidate.test.ts --maxWorkers=1
```

## Published paths

```text
docs/cloud-handoffs/2026-12-29-candidate.md
scripts/release/candidate.ts
tests/scripts/release-candidate.test.ts
```
