# Clear relay quota notices after moving to iCloud, 29 December 2026

## Scope

Stop reading a former relay’s quota after switching to iCloud. Clear its old warning and ignore responses from earlier visits even after switching back to the same relay. Reset the Settings reading on enrollment changes so a previous relay’s usage cannot fill in for a pending reply.

Related work includes #1, #607.

## Source and review order

The review branch `codex/cloud-swarm-20261229-sync-usage` starts at `12a1fbc0f7749ffe5365999d66a73e1ce2d09d0d`, the main commit checked before publication. Its original offline checkpoint is `45b327557ff342b7a86e8af51b98c66052d6fb9c`. The PR consolidates the code and tests from that checkpoint with this handoff. The PR head identifies the published snapshot. The IDs below identify the offline source commits, oldest first.

```text
abb1d4046f2150c7b20944c688bf12640bee0e90 fix(sync): stop relay storage checks when a vault moves to iCloud
2e82bf35f8b7dd61bf9db598d58209b1a5e7b468 docs(sync): record relay usage checks across iCloud moves
7f39696f8a50315916205407981731c1cebe7160 fix(sync): reset Settings storage readings on relay enrollment changes
45b327557ff342b7a86e8af51b98c66052d6fb9c docs(sync): record Settings enrollment recovery checks
```

This covers the main window and Settings. Requests that already started can still finish. Validate transport changes and quota recovery on physical devices with disposable test data.

## Verification

[Phase 2 #1](https://github.com/devot-notes/devot/issues/1) and [#607](https://github.com/devot-notes/devot/issues/607). A vault can retain relay enrollment and its previous URL after moving to iCloud. Three tests reproduced unwanted checks, a stale warning and a reply from an earlier visit being shown after returning. All 92 tests in four suites passed following the change. The integration test supplies synthetic IPC. It does not create a cloud account or perform a real migration. Two more mounted cases reproduced Settings displaying the previous full relay while a connection to a new or re-enrolled relay was pending. Resetting the usage row on enrollment changes fixes both. All 94 focused tests and 71 documentation checks passed.

Run the focused checks from a clean checkout, then run the full `pnpm test:fast` suite and the applicable repository gates before merging.

```sh
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test:fast src/renderer/src/settings/SyncSection.test.tsx tests/renderer/sync-usage.test.ts --maxWorkers=1
DEVOT_UI_WORKERS=1 pnpm test:ui --project=webkit tests/ui/sync-settings.spec.ts --retries=0
```

## Published paths

```text
docs/cloud-handoffs/2026-12-29-sync-usage.md
src/renderer/src/settings/SyncSection.test.tsx
src/renderer/src/settings/SyncSection.tsx
src/renderer/src/syncUsage.ts
tests/renderer/sync-usage.test.ts
tests/ui/sync-settings.spec.ts
```
