# Same-paragraph offline recording protocol · 2026-12-31

Branch `codex/cloud-curation-sync-20261231` starts at verified main
`941b3fae06701fbd4904b53f16d0c66efaa5ea28`. Commit
`151c5d69a3dbf025ee4196b9a761234d8872f9ac` adds four cases in
`tests/core/sync-engine.test.ts`. This document is the only follow-up.
No product changes. Independent of MCP. Apply only on a clean branch and
review adjacent relay tests if the base moves.

[Editorial request](https://github.com/SwiftOldDriver/iOS-Weekly/issues/5564#issuecomment-8206933220)
and [iCloud item 7](https://github.com/devot-notes/devot/issues/607) remain
open for evidence. No physical devices or video were available here.

## Reproduce the automated result

Use the repository Node 24 and pnpm with the normal SQLite test prerequisites.

```sh
pnpm install --frozen-lockfile
pnpm test:fast tests/core/sync-engine.test.ts tests/core/mirror-read-back.test.ts tests/relay/node.test.ts -t 'one paragraph|compare-and-swap|keeps the file aside when the note changed in Devot too'
```

Six passed on Linux, including both reconnect orders for both edits.
Two separate SQLite databases run real note services and sync engines against
the Node relay. Closing the relay forces both clients offline. The test
restarts it on the same store and explicitly reconnects each peer. The test
transport leaves records unsealed. No Apple network, Rust encryption or
native views are exercised.

The first expectation of two notices failed. In this ordered exchange only
the second peer pulls divergent bodies. It emits one merge notice pointing to
its exact pre-merge revision. The first peer then sees a superset, with no
two-sided notice. Ordinary history may be throttled by a recent body snapshot.
See src/core/sync/records.ts (bothEdited) and engine.ts (keepVersion and
keptLately). The tests check the actual retained text and repeat sync for
idempotence. This explains the observed behavior without altering production.

The separate Node CAS test rejects a stale version. The Rust test
`compare_and_swap_rejects_with_the_server_tag_and_the_retry_with_it_wins`
in src-tauri/src/sync/cloudkit/tests.rs uses a CloudKit fixture. Neither
proves an actual stale CloudKit change tag was rejected on hardware.

## Recording script for the owner

Use an existing approved isolated synthetic library on both physical devices.
Stop if isolation requires changing accounts, entitlements or plans. Do not
touch a personal library. Record only the test windows, suppress personal
notifications and keep captures private pending review. Never show pairing
codes, identifiers, paths, tokens, account details or raw sync payloads.

1. Slate the build number and version on each device, source SHA if known,
   hardware models, macOS and iOS versions, transport, timezone and run ID.
   Record both screens continuously with a shared clock or one external
   camera. Use iCloud for #607. Label any relay run separately.
2. On Mac make a fresh note titled Offline plan plus the run ID. Enter the
   single line below with one final LF. Confirm both sides match and report
   sync complete. Close and reopen before proceeding.
3. Disconnect all Mac network paths including Ethernet. Enable airplane
   mode on iPhone and verify Wi-Fi is off. Show the offline state and the
   different saved bodies on both screens before reconnecting.
4. For run A insert `north ` before `station` on Mac. Insert `folded `
   before `map` on iPhone. For run B use a new baseline, select just
   `noon` and replace it in one action with `six` on Mac and `five` on
   iPhone. Do not retype the entire note.
5. Reconnect iPhone first. Wait for its push to finish with Mac still
   offline. Show Mac still has its own text. Reconnect Mac with the test note
   open. Record the first merged text and every notice before editing. In
   the Mac merge notice choose Review Changes and inspect Before a merge.
   Match the old Mac body exactly. Document a missing notice or unavailable
   revision explicitly. Do not use the AI authorship banner as proof.
6. Compare both screens. In B record the actual order before manually
   replacing the joined words with `five or six` on the second device. Let
   both sync. Reopen both apps, verify the final text, sync once more and
   check for silent losses, duplication or a recurring notice.
7. Repeat A and B from fresh notes with Mac first. Capture the phone's
   actual UI, including any missing review affordance. The core callback
   does not establish phone UI parity. Repeat the four-run set once.
8. For #607 separately attempt a near-simultaneous reconnect. Retain only
   sanitized diagnostic events for stale-tag refusal, fetch, retry and
   accepted merge with timings. A pull-first merge can avoid rejection.
   If there is no observable server rejection, leave that item unverified.

| Checkpoint             | Body excluding final LF                                  |
| ---------------------- | -------------------------------------------------------- |
| Start                  | Meet at noon by the station. Bring the map.              |
| Mac A                  | Meet at noon by the north station. Bring the map.        |
| Phone A                | Meet at noon by the station. Bring the folded map.       |
| A converged            | Meet at noon by the north station. Bring the folded map. |
| Mac B                  | Meet at six by the station. Bring the map.               |
| Phone B                | Meet at five by the station. Bring the map.              |
| B automatic            | Meet at sixfive by the station. Bring the map.           |
| B other accepted order | Meet at fivesix by the station. Bring the map.           |
| B after human review   | Meet at five or six by the station. Bring the map.       |

For each take log run ID, order, offline times, reconnect times, both raw
merged texts, notice device, history match, manual decision, both final texts
after reopen, evidence timestamps and deviations. Flag any missing input,
unresolved divergence or unavailable history. Never edit out a failed take.

## Separate external Markdown control

Use only a disposable local mirror with Bring Back Outside Edits enabled.
Follow tests/core/mirror-read-back.test.ts. Establish Plan.md as
`# Plan\n\nOne\n`. Arrange an outside save of `# Plan\n\nOutside\n` and an
in-app save of `# Plan\n\nInside\n` before the next mirror scan. Record the
notification and open both files. Expect the app and Plan.md to keep Inside
and Plan (edited outside Devot).md to keep Outside. If an early scan imports
the first edit, record that race and retry with a fresh note. This is file
preservation, separate from the two-device CRDT merge.

Local repository gate on this branch passed format, lint, typecheck and
pnpm test:fast (10,331 passed, 42 skipped, 225.87 s). No threshold changes.
The request for real Mac and iPhone evidence remains outstanding.
