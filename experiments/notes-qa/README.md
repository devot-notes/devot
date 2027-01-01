# Devot Notes · NSH editor QA

This opt-in experiment exercises one Notes window on disposable fixtures. The shipping app, its build, database, sync and entitlements are unchanged. Keep using the original app for real notes. There is no migration, fallback launcher, account, model or service here.

**Synthetic data only.** The QA identifier is `org.devot.notes.nshqa.batchqa`. The app uses plaintext NSH storage with a versioned `.v15.` namespace and an in-profile export outbox. The profile is shared with earlier builds of this specific v15 experiment. Use a fresh, isolated test profile. Never import a personal library or point this at another app's storage. Only choose the generated Weekly.png when testing the picker.

## Run from the repository root

Use Node 24 with the repository's pnpm and TypeScript, Python 3.11+, and [NSH 0.12.0](https://github.com/longbridge/nsh/releases/tag/v0.12.0) (`7b4d3a7`) on PATH. Prepare the repository as in [development](../../docs/development.md), including the native SQLite test dependency. The separate npm lock is only for a second Yrs reader. No NSH toolchain is downloaded by the runner.

```sh
lab=experiments/notes-qa
pnpm install --frozen-lockfile
npm ci --prefix "$lab/interop" --ignore-scripts --no-audit --no-fund
bash "$lab/check.sh"
```

Use `--offline` on both installs with populated caches. The runner generates projects under the OS temporary directory, checks types, runs the app tests, builds offline, and checks independent readers, commands, reading and persistence. Run it on a trusted checkout. The driver invokes code from the generated projects. It prints the temporary paths for inspection. No outputs belong in Git.

For a fresh app project without the optional replay dependency, run the following with the workspace installed. The Linux build produces JS and bytecode. Packaging and native interaction require a Mac with the supported SDK and offline NSH assets.

```sh
kit=$(node experiments/notes-qa/prepare.mjs find)
export NSH_TSC="$PWD/node_modules/.bin/tsc"
(cd "$kit" && nsh check --tsc "$NSH_TSC" && nsh test && nsh build --offline --release)
# Optional native checks in an isolated test account, without distribution
(cd "$kit" && nsh test --headless --target macos --release --offline Indent.test.tsx Find.test.tsx)
(cd "$kit" && nsh package --target macos --offline)
```

Open the QA app only. Try Find and links, replace a match, type over the selection, undo and switch to Split. Edit a table cell, navigate by heading and save. Search the 10k library, edit one result, check that switching with unsaved changes is blocked, then save and relaunch. Check the source bytes, selection, metadata and the outbox in the disposable profile. Preserve failures, including native picker cancellation or focus loss.

## Review map and limits

| Area                                                           | Exercised here                                                                                                                                            | Still requires the original app or further validation                                                                                                             |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App.tsx.in, Library.tsx.in, shelf.ts.in                        | Keyboard navigation, bounded 1k and 10k results, same-title notes, create, rename, pin, tags, notebook, trash, restore, checkpoint and dirty-state guards | Fixture catalog only. No production search index, permissions, permanent deletion or sync.                                                                        |
| document.mjs, source-actions.mjs, format-action.mjs            | Source edits, Unicode, Find, regex captures, grouped replacement, table transforms, WikiLink examples, undo and redo, 16 source commands                  | Find and formatting need one selection and at most 256 Ki UTF-16 units. No 5 MiB formatting, Vim or full multicursor parity.                                      |
| Reading.tsx.in, Outline.tsx.in, write-hints.mjs                | Paged Preview and Split, heading jumps, fenced code, local math, links, tables, optional source hints and Focus                                           | No full Write mode. Hints default off and stop beyond 4,096 units or 80 labels. No arbitrary HTML, remote images, script, plugin or diagram execution.            |
| attachment.mjs, proof.mjs                                      | One 672-byte PNG, fixed Markdown fixtures, original CRLF bytes before edits and LF after edits, save fault injection, cross-process snapshot replay       | Picker automation and native disk restart on this revision remain open. Snapshot injection does not establish disk durability or encryption.                      |
| replay.mjs, batch-replay.mjs, service.test.mjs, shelf.test.mjs | Actual NSH checkpoints, production seed function, Yjs/Yrs retry, offline peer convergence, separate TypeScript NoteService and temporary SQLite reopen    | No live Rust Store connection, CloudKit, device conflict, authorship, history, mirror or backup validation.                                                       |
| chrome.ts.in and material-policy.py                            | Light and dark states, focus, one opt-in mode group on supported macOS 26+, solid default and macOS 15 fallback                                           | Reduce Motion keeps solid controls. Leave Glass off for Reduce Transparency. Native IME, VoiceOver, reduced transparency, GPU and signing remain unverified here. |

## Measure like for like

Generate fresh kits from each revision. Set CONTROL to the other trusted kit's absolute directory. With only this revision, use a second freshly generated kit as a repeatability control. The Linux scripts alternate ABBA. Keep the same NSH, hardware, fixture hashes, appearance, selection and workload. They use Linux RSS accounting. Neither measures physical keystroke-to-display latency.

```sh
results=$(mktemp -d)
candidate=$(node "$lab/prepare.mjs" find)
python3 -B "$lab/indent-profile.py" "${CONTROL:?set CONTROL}" "$candidate" "$results/indent.json"
python3 -B "$lab/resident.py" "$CONTROL" "$candidate" "$results/resident.json"
```

For native comparison, `python3 -B "$lab/native-modes.py" "$candidate"` prints a separate driver directory. Pair its Solid and Glass cases on the same display at fixed widths. Check appearance and geometry before timing. Keep cold and warm samples separate. Capture process footprint, scroll hitches and presented frames separately from driver waits. Leave OS preferences unchanged.

Earlier synthetic measurements are context for review, not release thresholds.

- Linux v14 to v15, 20 Tab and 20 Undo actions per arm over eight selected rows, five changed. On 5 MiB, Tab p50/p95 went from 204.61/226.32 to 28.61/33.11 ms. Undo went from 206.44/236.00 to 30.64/112.53 ms. Maximum process RSS went from 365.01 to 297.25 MiB. On 200 KiB Tab p95 increased from 8.77 to 9.51 ms. The separate 5 MiB Split typing p95 was still about 120 ms.
- Earlier v12 Mac test host, 111 AppKit checks passed. Toggling the material reversibly changed pixels at two widths. Driven 200 KiB input p95 increased from 137.19 to 191.86 ms with Glass. The 5 MiB workload reached roughly 730–743 MiB even with solid controls. These numbers describe a different build and test host. No current native performance conclusion follows.
- Earlier v13 Mac test host, 123/123 AppKit and 126/126 headless checks passed. Four of five extra pointer checks passed. Clicking an exact hidden marker remains unconfirmed. Across 16 processes and 480 keys, hints off/on changed driven end-input p95 from 141.97 to 140.05 ms for normal text and 142.28 to 154.11 ms for bold text. Keep hints off by default.
- In separate v13 Mac trials, 5 MiB one-pane idle RSS was 256.8–257.0 MiB. Split used 287.3–288.1 MiB. Fifteen input/undo cycles in one pane reached 680.7–685.7 MiB. Appending the same 30 characters by paste versus individual keys left 373.09–373.22 versus 679.44–679.52 MiB steady RSS. The full workload reached 735.6–736.1 MiB. Compare event snapshots and undo retention next. RSS alone cannot identify retained objects or establish a leak.

## Handoff

The isolated Linux review build reproduced all 38 files of the frozen app kit byte for byte. The harness passed 139 app tests, eight table controls, eight reading controls, four injected save failures or pending-save cases and five SQLite cases. It replayed both large-note updates twice through each engine. The cross-process test explicitly injects the previous synthetic snapshot. Recheck actual native restart and file selection separately.

The local consolidation commit is `070f132867e3066a221ee0f34b787000b9c58eaa`. The follow-up adds native evidence and uses strictly type-checked JavaScript for the three repository controls. The experimental tests stay outside shipping TypeScript projects.

Review branch `codex/devot-notes-nsh-qa-review` starts at `941b3fae06701fbd4904b53f16d0c66efaa5ea28`. The source is consolidated from local implementation `8a259ed4068dd525d2427f11dc47450d65401a96` and snapshot `7549d1b9d7653751507f205a6348255eeb81b526`. Those two IDs identify prior experiment archives, not required upstream refs. The generated app keeps the v15 identity. The review commit and tree are recorded in the pull request.

Start with the fixture generator and app, then the storage tests and the profiling drivers. No other experiment or proposed PR is a prerequisite. Keep this draft out of release builds and queues. Repeat native and data-integrity gates before considering any integration.

## Large-note completion follow-up

Compare with the original review head `96451174306d7afc81876cadb96b2bd3c26384d7` on this branch. Only the QA Editor and two test templates changed alongside this note. The command implementation already returned an empty completion list above 256 Ki UTF-16 units. NSH still requested an answer on each ordinary letter. The Editor now uses the existing size condition to stop those requests. It explicitly closes an open menu when crossing the limit, because NSH can keep filtering the previous suggestions without another request. Undo can cross back and restore completion. The text, history, Yjs validation and persistence paths are unchanged.

Use `bash experiments/notes-qa/check.sh`. The headless-only Appearance suite counts operations after the first key. The original sent 29 operations for the following 29 keys. The new test requires zero additional operations and exact text and undo. Find covers the exact limit, an existing suggestion one unit above it and completion after paste, undo and redo. Repeat Find in the native driver. The synthetic tests do not establish physical IME or native selection behavior.

To reproduce the comparison, use a fresh process per case and alternate the two kits ABBA, then BAAB. In the headless 1320 by 820 window open Examples, select 200 KiB or 5 MiB, focus Source and press Mod+Down. Paste `abcdefghijklmnopqrstuvwxyz1234` once, type the same suffix one key at a time, or repeat x then Mod+Z 15 times. Use separate sessions. Record each action with the driver clock. Sample only that Linux test process, every 8 ms. Use the last 80 ms of a second 160 ms idle period before inspecting text. Verify the exact body, undo and redo, unsaved switch guard, save and reopen, and apply each checkpoint twice through both readers.

| Linux headless workload      | Input p50/p95 ms, old to new | Median settled RSS MiB, old to new |
| ---------------------------- | ---------------------------- | ---------------------------------- |
| 5 MiB, 30 keys               | 29.05/121.55 to 25.38/45.75  | 283.63 to 274.91                   |
| 5 MiB, one paste             | 31.26/41.10 to 31.60/43.73   | 247.32 to 248.54                   |
| 5 MiB, undo during 15 cycles | 31.18/124.25 to 31.32/40.27  | 270.69 to 268.17                   |
| 200 KiB, 30 keys             | 3.37/6.89 to 3.12/5.48       | 178.26 to 175.83                   |

Four processes per cell give 120 key samples, 60 cycle undos or just four pastes per version. The paste p95 is the maximum. During the four post-input history checks per version, undo after 30 keys at 200 KiB worsened from 6.75 to 17.94 ms. No general speedup is established. The unchanged original toolbar budget also failed at 20.37 ms against 16 ms in a focused Linux run. Nothing here modifies that check.

The same 5 MiB final text produced 63–66 byte Yjs updates across both append cases. The typed path still delivers 30 whole editor values. RSS cannot distinguish allocator retention, editor history and live snapshots. The earlier native difference remains unexplained. Repeat the same paired workloads on the Mac, including the cap crossing and real keyboard, before any integration.

## Guarding an unsaved QA draft

This change follows [84573d7](https://github.com/devot-notes/devot/commit/84573d76fb5627f2ed21aeea91f34b6b7f629b5a) on the same review branch. It adds a close decision in App.tsx.in and headless controls in Exit.test.tsx.in and save-guards.py. The Yjs writer, namespace, update cap and storage format are unchanged. There is no new recovery key or backup.

On an oversized update or a storage quota rejection, the window explains why the save failed. A normal window close or Quit checks the live editor against the validated body, including a fresh read before a destructive choice. A pending write or metadata form blocks exit. Cancel keeps the original window. Explicit discard takes a second decision. Copying the draft requires separate confirmation because the system clipboard replaces its previous content and may sync to other devices. It does not mark anything saved. Verify the copy before leaving. No clipboard read or automatic copy occurs in the app.

### Capacity and durability

- The QA adapter refuses an encoded update above 262,144 bytes. A deterministic Yjs replacement produced 262,144 and 262,145 bytes from adjacent input sizes in the same test document. At the limit the accepted JSON record and its key used 786,676 UTF-8 bytes. The limit is on the binary update, independent of the shared storage quota.
- The pinned NSH 0.12.0 declarations for StorageModule document 5 MB for the entire application. An I/O failure can leave a newer value readable in the process. A read after rejection does not establish durability. A clipboard request can also return an unconfirmed result.
- In a detached study, replacing the same 5 MiB example produced a 5,242,930-byte Yjs update. An experimental block dictionary could represent repeated ASCII in 7,275 bytes including its key. It rejected 1,280 distinct 4 KiB blocks and even a full re-insertion of the long Markdown fixture with a single character changed. Three simulated reopens of the repetitive case cannot establish general recovery. No part of that prototype is in this branch.

### Acceptance

Run `bash experiments/notes-qa/check.sh`. Its exit driver uses only headless simulated windows, Quit requests, alerts and clipboard. It replaces a 5 MiB example after saving a small edit, verifies the prior checkpoint, exercises both cancel paths and two-step clipboard consent, checks all copied bytes, undoes to saved, closes and reopens the old snapshot. Additional cases cover an invalid checkpoint, Chinese prompts, Preview, Split, explicit discard, pending metadata and a rejected or pending storage write.

The supported hooks are Window.closeOnPress, onClosePress and Application.on('quitRequest') in the pinned nsh/desktop declarations. On a disposable Mac profile repeat with the red close button, Cmd+W, menu Quit and Cmd+Q, including during a write, native IME composition and a canceled alert. Check that ordinary close and quit after save still work and that the previous checkpoint survives an actual process restart. Inspect clipboard behavior only with an explicitly approved disposable clipboard and synthetic text. The headless driver does not establish AppKit behavior, physical disk recovery, force-quit or shutdown protection. Keep this a draft.

### Driver cost

The Linux NSH driver ran ABBA then BAAB on the prior and guarded kits, four fresh processes per arm and size. Each typed 30 keys, saved and reopened from an injected snapshot. The 5 MiB case then replaced the entire note with distinct blocks, tried to save, and undid. Only the guarded kit could also cancel Close and approve a simulated clipboard copy without losing the window. Input p95 pools 120 keys per arm. The other p95 values are maxima of four and include driver scheduling.

| Linux headless action     | Prior p50/p95 ms | Guarded p50/p95 ms |
| ------------------------- | ---------------- | ------------------ |
| 200 KiB key               | 2.78/3.77        | 2.82/3.86          |
| 200 KiB small save        | 20.41/20.72      | 20.49/74.84        |
| 5 MiB key                 | 24.29/35.66      | 24.49/34.49        |
| 5 MiB small save          | 21.19/21.94      | 21.12/22.56        |
| 5 MiB reopen              | 260.17/267.60    | 263.64/340.59      |
| 5 MiB replacement refusal | 26.66/74.71      | 113.12/124.26      |

The refusal now includes an explicit alert. The guarded Close and copy steps measured 101.41/101.44 and 209.65/225.73 ms. Peak test process RSS including the extra work reached 516.35 MiB versus 495.40 MiB. An operation probe reduced full editor reads across a scripted refusal, cancellation, copy, undo and clean close from six to two. Alert latency stayed similar. No overall speedup or physical input timing is inferred.

## Vertical carets in source · v20 QA handoff

Test on a disposable note in Edit or Split. At the beginning of `one` above `two`, press Control+Shift+Down, then type a hyphen and a space. Both rows should become Markdown list items. Escape leaves the newest caret. Control+Shift+Up adds a caret in the other direction. Repeat to extend. Find and the library keep keyboard focus. Formatting, table and link commands that need one selection still require it.

The defaults come from `edit.addCursorAbove` and `edit.addCursorBelow` in `src/renderer/src/commands/registry.ts`. The original binds CodeMirror's vertical commands in `src/renderer/src/editor/lineCommands.ts`. The QA app binds only the focused source editor and runs the documented NSH 0.12 EditorRef commands. No second selection model or text rewrite is involved. The outline uses the last selection, which NSH reports as primary.

The starting draft head was `34769f8dca7d88dc75df3154410ef0dc6cfbebc8` on main base `941b3fae06701fbd4904b53f16d0c66efaa5ea28`. Only App.tsx.in, Navigation.test.tsx.in and this handoff change. The five added navigation tests failed on that head and passed after binding the shortcuts. They cover both directions, a range next to an emoji, Escape, Find, a formatting refusal, dirty state, undo, redo and snapshot reopen. Run `nsh test Navigation.test.tsx` in the generated find kit. The matching original UI case is in `tests/ui/editor-commands.spec.ts` (Ctrl+Shift+Down).

Linux headless ABBA used two fresh processes per arm and ten cycles per process. Each cycle selected document start, pressed Control+Shift+Down, typed q and undid. Redo, save, switch and reopen followed. The old arm inserted once and the new arm twice, so the added work differs. The eight checkpoints matched CodeMirror command transactions at line starts with fixed line-start geometry and survived duplicate Yjs and Yrs delivery. These are driver timings, not physical latency.

| Size    | v18 input p50/p95 ms | Two-caret input p50/p95 ms | Add caret p50/p95 ms | Two-caret undo p50/p95 ms |
| ------- | -------------------- | -------------------------- | -------------------- | ------------------------- |
| 200 KiB | 3.88/6.44            | 9.15/10.82                 | 1.64/30.41           | 8.71/10.48                |
| 5 MiB   | 26.05/38.79          | 27.75/43.29                | 1.61/2.18            | 30.64/40.83               |

A 200 KiB add reached 101.99 ms and undo reached 104.19 ms. The 5 MiB candidate peaked at 307–322 MiB in this narrow test. Keep the original app for large or real documents. Do not infer native speed, physical geometry or full multiple-selection support from this result.

**Keep this a draft.** Recheck actual AppKit keyboard routing, wrapped lines, short lines, directional selections, CJK composition, shortcuts with assistive technology, focus restoration, close protection and a real disposable restart. Retain the original editor for Vim, remapping, full selection history, occurrence commands, full Write and the real storage path. The original Vim integration also handles registers, input methods and undo modes. Plain Editor commands do not implement those semantics. No release, sync, storage or account changes.
