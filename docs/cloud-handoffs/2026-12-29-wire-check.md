# Full payload equality in the storage regression, 29 December 2026

## Scope

Exercise the full 1 MiB framed Yjs payload with a direct byte comparison. Keep the exact array constructor and strict equality for every remaining field.

Related work includes #1266.

## Source and review order

The review branch `codex/cloud-swarm-20261229-wire-check` starts at `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d`, the main commit checked before publication. Its original offline checkpoint is `a7ad39aaf9348bec60660386f419a791b8067f35`. The PR consolidates the code and tests from that checkpoint with this handoff. The PR head identifies the published snapshot. The IDs below identify the offline source commits, oldest first.

```text
1a1155a28d28200cb5f7c341da0555ac6b2b983e test(storage): compare full framed Yjs bytes without per-byte assertions
a7ad39aaf9348bec60660386f419a791b8067f35 docs(storage): record framed note comparison measurements
```

Test infrastructure only. A mutated byte must still fail. The native Base64 case needs its supported runtime.

## Verification

[#1266](https://github.com/devot-notes/devot/issues/1266) and the combined fast suite. The generic matcher took 4,695 ms of a 4,852 ms case recursively comparing the 1 MiB document. Preserve the class, every field and all bytes with the existing byte comparison. One changed bit failed as expected. The matched case took 177 ms and the final uninstrumented run 81 ms. Fifteen tests passed and one native Base64 test was skipped. No production code or time budget changed.

Run the focused checks from a clean checkout, then run the full `pnpm test:fast` suite and the applicable repository gates before merging.

```sh
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test:fast tests/renderer/wire-storage.test.ts --maxWorkers=1
```

## Published paths

```text
docs/cloud-handoffs/2026-12-29-wire-check.md
tests/renderer/wire-storage.test.ts
```
