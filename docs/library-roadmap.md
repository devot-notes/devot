# Library architecture delivery plan

Work locally on the MacBook Pro in devot, branch codex/library-reliability, starting at 630dc16c. Keep one writer. Use disposable databases and fake transports. Preserve offline use, existing formats, per-notebook access and the user's current data. Record each verified slice below. Check off a milestone only when its production paths and failure cases work.

## Data safety

- [x] R1. Abort a restore if any editor cannot persist changes. Test caller and peer failures, late replies, cancellation, timeout, retry and successful reload.
- [x] R2. Share lifecycle rules across quit, update, restore, data relocation, migration, import and maintenance where present. Fence new writes, drain pending work and resume on abort. Exercise crashes, concurrent writers, disk failures and the combination of restore, two devices and mirror.
- [x] R3. Inventory write sources, consumers and repair paths. Define local health from pending saves, backups, sync, index, attachment and mirror state. Test missing and unavailable services.

## Shared infrastructure

- [x] C1. Connect editor, other windows, sync, import, mirror, API, CLI, agents, plugins and history to typed library changes. Preserve transactional dirty tracking, handle duplicates, restart and missing events. Verify downstream UI, sync, mirror, history and indexes.
- [x] C2. Standardize index versions, invalidation, catch-up and rebuild. Unify background status, bounded scheduling and recovery. Verify attachment ordering and interrupted rebuilds.
- [x] C3. Enforce an operation matrix for actors, lock transitions, notebook access, licence, privacy and platform capabilities. Exercise revocation during work. Keep native enforcement and test TS, Rust and Swift contracts.
- [x] C4. Benchmark 100k notes, long-lived Yjs edits, attachment backlog, concurrent edits, initial sync and 1k agent writes. Record resource usage and address measured regressions.

## Product features

- [x] K1. Build rebuildable task, property and link indexes with shared Markdown examples, scoped queries, stable source references and freshness checks. Integrate search, graph, AI and MCP.
- [x] K2. Ship global tasks and saved dynamic views on the query layer. Verify live changes, access filtering, navigation and cross-device behavior.
- [x] A1. Track agent operations, actor, scope, affected revisions and outcome. Ship batch preview, approval, diff, scoped grants and conflict-safe undo. Test partial failures and intervening human edits.
- [x] H1. Ship localized Library Health with save, backup, sync, search, OCR, semantic and mirror status, diagnostics and targeted repair. Verify offline, locked, read-only and degraded states.
- [x] V1. Run formatting, lint, type checks, fast tests, Rust checks, relevant Apple and UI coverage and benchmarks. Record remaining platform limits and review the final diff.

## Verification log

Baseline on 630dc16c: 101 focused tests passed with local relay binding available. Sandboxed loopback failed. No native baseline assumed.

### Restore and change reporting

R1 introduces numbered restore requests, an explicit failure vote and a strict caller flush. On prepare failure the peer retains its worker. Aborting a round releases its input and compaction holds. The Rust gate ignores a stale vote or an unrelated window. The quit path already has a separate numbered guard that supports intentional discard. Keep that distinction in R2.

| Origin                                           | Current delivery                                                                              | Recovery or next check                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Core edits, history, import and mirror read-back | StorageAdapter through libraryWrites in observeWrites and WireStorage through reportingWrites | Note relay carries live edits. Verify held editors on external merge.                 |
| Batch purge and welcome seed                     | Same registry after a successful write                                                        | Notify other main windows only for a successful seed.                                 |
| Drawing and seen markers                         | Drawings wake sync without rewriting Markdown. Seen markers refresh lists only.               | Regression tests must keep these scopes separate.                                     |
| Other processes                                  | WAL changes and data_version in watch.rs, then DB_CHANGED                                     | Merge stored state before saving and widen unknown scope to the whole library.        |
| Local API and agents                             | DB_CHANGED may include affected IDs                                                           | Verify permission revocation and direct write paths against Rust storage.             |
| Incoming sync                                    | Transport records and per-record merge, including attachment-first ordering                   | Exercise restore, external edit and sync together.                                    |
| Durable consumers                                | sync_records, search_stale and image_text_stale                                               | Keep SQLite authoritative. In-process notifications alone cannot recover missed work. |

R3 and H1 add an on-demand snapshot in Backups. The database reports counts in one quiet read with app-lock grants checked before and after. Missing status stays unavailable. The panel shows this window's save failures, current sync and mirror state, attachment and search queues and semantic progress. Search repair uses the existing rebuild command. Remaining work includes degraded-state UI, diagnostic export and attachment repair.

Checks during this slice: full fast suite after restore and change reporting passed 9,060 tests. Full cargo test passed with 1,880 library tests and seven ignored. After adding health, targeted Rust storage tests, Clippy, all TS configs, lint and 86 focused tests passed. An ego-browser session against the in-memory build confirmed a 1,024-note fixture, seven queued attachment notes, 24 pending semantic notes, no dialog overflow and restore round 11 freezing input then reloading. No production database was opened. Repeat full suites at the final revision.

### R2 · Coordinating replacement

A fault-injection test reproduced the previous failure: an error writing restoredAt could report failure after live pages had already been overwritten. Migration and marker validation now run in a private, disposable SQLite copy. Publishing it takes one SQLite backup step on the database thread. This temporarily needs room for the staged library in addition to the safety snapshot. SQLite rolls back the final step on a full destination. Tests cover failed and silently ignored marker writes, a conflicting migration, reopening after SQLITE_FULL, corrupt snapshots, raw recovery, interrupted snapshot cleanup and the existing killed-writer crash test.

The database queue drains earlier jobs and rejects content, conditional and derived writes crossing replacement with E_STORAGE_BUSY. OCR carries the generation from input through recognition and output. The scope is this application's Db handles. Uncoordinated processes writing SQLite directly do not participate in the application gate.

Main windows wait for accepted capture, HTTP, MCP, clipper and CLI calls and refuse new calls while replacing. Both initiating and peer workers hold imports at file boundaries, drain the mirror before the final save and hold revision compaction. A cancelled round releases only its own holds. The existing quit handshake covers restart to update in exit.rs and retains its explicit discard policy. The data folder is selected by build at startup and has no live relocation command. Search maintenance runs in the same database queue.

Verification: the native suite passed with 1,884 library tests and seven ignored before the final OCR and disk-full additions. The subsequent 75 targeted native tests passed. Frontend runs passed 128 focused tests, then 67 host and lifecycle tests. The local relay suite passed all 11 tests, including both Keep and Merge with two SQLite devices and a simultaneous outside edit in a temporary mirror. Type checks and lint passed. Remaining integration checks include a real native multi-window restore during an active import and a restart immediately around the copy boundary.

The restart check now passes on macOS. A subprocess exits without running SQLite destructors after the first 16 pages of a deliberately split copy. Reopening retains the old note and no restore marker. Another subprocess exits directly after the production publication call. Reopening returns the restored notes and their marker. Both databases pass the integrity check. Native multi-window interaction during import remains to be checked.

### R3 and H1 · Local status and repair

The inventory above covers the durable queues and the callers that invalidate them. Backups now shows the newest verified copy, active notes, unsaved work in the current worker, failed saves, full-text and attachment queues, semantic progress, sync and mirror state. Sync distinguishes skipped records, oversized files, an offline transport and pending writes. Database, semantic and worker reads each have a 2.5 second deadline. Only an expanded panel polls and the next pass starts five seconds after completion. Backup status comes from the dialog's list. A verified backup means the snapshot passed its check when made. It does not imply a fresh integrity check on each view.

Search repair rebuilds the index. A lock transition invalidates the rebuild grant. Explicit attachment retry clears empty or missing results in a transaction and requeues their notes. Legitimately blank images may be scanned again. Positive results and source bytes remain intact. A late hash cannot acknowledge an evicted result. The existing worker still handles recognition at idle. Maintenance remains available with a read-only licence and leaves sync dirtiness unchanged. Help → Export Diagnostics adds only aggregate search, attachment and sync queue counts. The log export runs off the main thread, rechecks access and falls back to unavailable if the database misses its deadline.

Verified with temporary SQLite databases, a mounted Backups dialog with mock IPC and an offline sync snapshot. Covered failed and hung probes, lock refusal, repair retry, read-only restore denial, polling teardown, unverified backups, durable requeue after restart, shared hashes, intact searchable results and path scrubbing. Passed 24 focused frontend tests, 26 attachment tests, four diagnostic tests and seven lock tests. Type checks, Clippy and lint passed. Native Finder presentation and scanning real user attachments were excluded.

The full fast run passed 9,073 tests. Full cargo test passed with 1,888 library tests and eight ignored, including child entry points exercised through parent tests.

### C1 · Recovering failed external reloads

A failed narrow patch previously consumed the event. The external listener now retains a full reload, combines later events and retries after 250 ms, one second and four seconds. Once those attempts are exhausted, focus or a new event can start another read. Teardown cancels the timer and ignores pending completions. The focused suite passed 22 tests including two new recovery cases after the full run. All TS configurations and lint passed. Remaining work includes recovering a completely lost notification and checking the typed path for native and plugin writers.

### C1 · Catching a lost notification

Peer windows, sync, host API calls and mirror read-back now share a typed invalidation. Old unscoped WAL events remain valid. Duplicate IDs coalesce, and batches beyond the 500-ID summary limit trigger a full comparison. CLI, imports and agent edits pass through the observed note service. Local plugin drawings use the drawing-specific write route. Revisions have a separate local callback, so compaction and snapshots can update visible history and comparisons without waking sync or rewriting Markdown. An external merge also refreshes matching history even if the note's update timestamp stayed fixed.

The native database queue samples a session-local revision, restore generation and SQLite data_version. The revision includes seen receipts and conditional saves, excluding derived OCR and sync bookkeeping. It can conservatively move on rollback. A visible renderer samples once a minute and on return. A changed sample or failed baseline triggers a full merge, including when the original event disappeared completely. A healthy event can therefore be followed by a redundant reload. No revision is persisted. On restart the app lists the database anew and resumes its transactional queues.

Checks passed for unannounced writes on two SQLite connections, replacement, refused writes, repeated samples, teardown, history-only changes, matching comparisons and oversized scope. Native Clippy and cargo test passed with 1,889 library tests and eight ignored. Frontend focused runs passed 48 and 35 tests, plus lint and type checks.

The full fast suite passed 9,080 tests across 769 files, covering UI state, sync, mirrors, revision history, plugin notifications, relay, import and storage contracts. The bounded recovery path intentionally tolerates duplicate notifications.

### C2 · Background scheduling

Two failing tests exposed unbounded behavior. A continuously full database inbox could prevent overdue full-text indexing indefinitely. The server now makes room for a 50 ms slice at most once per second while busy, allowing one slow note to finish. A recognition cache hit still loads and hashes every byte, so each cached attachment now consumes one batch slot. The worker yields before loading the next file. The regression tests first observed a stale queue under continuous reads and seven identical attachments processed in a two-file pass. After the fixes all 48 database and attachment tests passed.

### C2 · Index freshness and recovery

A reproducible restore with the same note ID and body version but different content returned the old semantic excerpt. A separate test reproduced an obsolete AI passage while a normal edit awaited indexing. Semantic cache v2 now stores separate body and image versions, checks candidates against live notes and withholds stale OCR excerpts. It binds its derived database to the destination SQLite schema cookie, which advances when SQLite publishes a backup. The worker also checks the application generation before serving a request. Graph and search discard results crossing a replacement or a revoked grant. The first start with v2 rebuilds the local vectors. Schema changes can also cause a conservative rebuild. This supports in-app restore, without a guarantee for arbitrary external replacement of the database file.

A failed embedding batch previously cleared work and published Ready. It now reports unavailable, drops the stale scan checkpoint and retries on the next poll even with no other edit. Losing the licence releases queued work instead of spinning. Full-text and OCR use the main schema migrations and durable stale rows. Semantic vectors use their separate disposable format. The Library Health panel combines the two queue depths with semantic progress. A full-text repair is transactional, OCR retries missing results, and an incompatible vector cache regenerates from local data.

Verified live and restarted restore, withheld excerpts after an edit or attachment deletion, an injected index write failure and subsequent recovery, model changes, attachment ordering, interrupted search repair and graph scoping. Full native checks passed with 1,895 library tests and eight ignored, plus Clippy and formatting. No user data, system language model or production relay was needed.

### C4 · MacBook Pro measurements

Measurements use temporary fixtures. Run the two ignored Rust tests by name only with the debug test binary under /usr/bin/time -l, passing --ignored --nocapture --test-threads=1 measure_large_library_pipeline measure_attachment_backlog. Run the TypeScript measurements with vitest run --project slow --no-file-parallelism --silent=false library-pipeline yjs.bench authorship.bench. These are local observations, not release-build latency targets.

| Workload                                                                                             | Observed result                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 100,000 small Markdown notes and 128 bytes of placeholder state per row, seeded in one SQL statement | 2.39 s to seed. All 100,000 rows appeared in both dirty queues. The database reached 108,261,376 bytes and WAL reached 67,108,864 bytes.                                                                                                                                                     |
| Budgeted full-text catch-up                                                                          | 9.56 s over 175 slices before reusing prepared statements within each slice, 7.54 s over 132 afterward. A full transactional rebuild took 2.23 s.                                                                                                                                            |
| List and search                                                                                      | Listing all summaries took 150 ms. Searching for a term in 100 notes took 17.56 ms median and 19.94 ms p95 over 21 runs.                                                                                                                                                                     |
| Preparing initial sync                                                                               | 4.17 s to page and read all 100,000 native records, in groups of 100 ordered by upload key.                                                                                                                                                                                                  |
| Attachment backlog                                                                                   | 1,000 images of 32 KiB with 100 distinct byte sequences took 1.52 s to drain. The fake reader ran exactly 100 times. The two native tests together used 16.85 s user CPU, 2.46 s system CPU and 62,423,040 bytes peak RSS.                                                                   |
| Long-lived Yjs note                                                                                  | 1,000 agent writes and 100 concurrent human insertions took 280 ms including incremental merges. Agent edits measured 0.26 ms median and 0.39 ms p95. State grew from 24,015 to 115,555 bytes. Both replicas agreed and reopening preserved all 1,000 write records. Process RSS was 146 MB. |
| Two SQLite replicas and an in-memory transport                                                       | 1,000 notes took 226 ms to push in 10 batches and 455 ms to pull. The fake transport intentionally returns only two records per page. Both queues settled at zero. Process RSS was 164 MB. Network, encryption and OS recognition are outside these timings.                                 |

The sparse-edit growth check exceeded its limit on the original diff implementation. The new implementation scans line feeds directly and backtracks over runs, avoiding objects for thousands of unchanged lines on body writes. All three diff APIs produced identical outputs to the prior implementation on 20,000 generated input pairs. The 15-test benchmark group passed normally and with concurrent sweeping disabled. An isolated rerun still exceeded the process CPU ratio once. Temporary instrumentation showed median worker-thread CPU of 259 µs and 742 µs for four times the input, while the process also charged concurrent work. No benchmark limits or assertions were changed. Recheck this timing in V1.

### C3 · In-flight HTTP and MCP access

Each holder has an independent grant that expires on token rotation, scope change or shutdown. Reapplying identical settings preserves the grant. After reading the request body the server checks the grant before dispatch and again before accepting the worker response. Reopening access cannot revive an old request. A 403 with E_HTTP_ACCESS_CHANGED withholds the result. A write already dispatched may still commit, so the MCP hint asks clients to check the note before retrying.

Verified both holders, unrelated token rotation, downgrade and re-enable, refusal before dispatch and a socket request that lost access during dispatch. Clippy passed with warnings denied and all 131 HTTP and MCP tests passed. Notebook and platform policy checks remain under C3.

### C3 · Operation matrix and revocation checks

| Actor or operation        | Enforced boundary                                                                                                                                    | During work                                                                                                                                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP and MCP note reads   | Separate native credentials and scopes. The core accepts only live, directly opted-in notebooks outside Templates.                                   | Compare access and deletion clocks. An off/on cycle cannot revive an old grant. Recheck note membership and body version before returning text. Withhold combined tag counts if scope shrinks.                                                                       |
| HTTP and MCP edits        | Native read-only scope rejects writes. The core checks both source and destination during update preparation.                                        | Before writing an update or append, recheck the source revision and notebook grants. This check precedes the write and does not make the worker's multi-call mutations atomic.                                                                                       |
| Ask Your Notes            | Semantic and keyword candidates share the final source check.                                                                                        | Drop moved, edited, trashed or revoked sources before constructing a prompt. No sources means no provider call.                                                                                                                                                      |
| Interactive generation    | User trigger, provider entitlement and allowed notebooks in the core. Native generation requires a licence and the initiating Mac unlock session.    | Recheck before worker execution, on native stream pieces and on return. The core checks notebook grants again on the final answer. Already transmitted text or displayed fragments cannot be withdrawn.                                                              |
| Automatic network actions | Privacy Mode forces remote images, embeds and automatic update downloads off, including stale patches, initial settings and optimistic window state. | Recheck the live settings when deciding whether to download or automatically join an iCloud vault. Unreadable settings deny these automatic actions. The owner can still join explicitly. Existing sync and explicitly requested generation keep their own controls. |
| iPhone bridge             | Swift direct AI operations cover settings and key management. Editor AI actions go through the page. Rust checks message fields.                     | Swift 6 compiled Message and DirectOp with warnings denied. A temporary harness round-tripped all 36 page and 44 direct operations, decoded the editor AI fixture and refused four unrecognized direct AI routes. This checks the wire contract only.                |

Remaining work includes native transaction-time notebook checks for external mutations, handling changes during streamed notebook responses and device-level acceptance. A Rust licence or lock check cannot infer source notebooks from a free-form provider prompt. Keep C3 open.

Regression tests reproduced stale AI reads, revoked edit targets, outdated question sources, a licence change during generation and conflicting privacy settings. The final fast run passed all 9,096 tests across 769 files. The Unicode diff fixture now uses escapes for its two ideographs, preserving its content under the repository language check. Type checking, formatting, lint, Swift literal checks and Clippy passed. The complete native suite passed with 1,902 library tests and ten ignored, including a separate main-thread integration run. No production provider or iCloud account was used.

### C3 · Streaming notebook grants

The generator now serializes live notebook checks before delivering queued stream batches. Pieces received while a read is pending use the next check. Revocation cancels the native stream, retains the access error, and suppresses queued or late channel messages. The transport cannot recall text already delivered. A burst shares one read and keeps callback order. Three regression tests failed before this change. All 47 provider, edit, suggestion and Ask Your Notes tests passed afterward, together with lint and type checks.

### C3 · Transaction-time external note checks

HTTP and MCP calls now use separate note services per operation. Binary note writes, metadata updates and note-tag links carry the source and destination notebook IDs and access and deletion clocks through the worker. SQLite checks them in the write transaction, rejects Templates, refuses insert collisions, and verifies live membership before an existing note can change. Grant metadata stays out of the document and sync rows. The owner and sync continue using the ordinary write path. Scope is supplied by the trusted worker, so this is a race check and does not authenticate an arbitrary renderer. It also does not turn multiple writes into a single transaction.

Verified worker and native frame handling, malformed grants, revocation by a separate connection, stale destination clocks, membership mismatch, duplicate insertion and unchanged note and tag state after refusal. All 9,101 fast tests passed. Native tests passed with 1,905 library cases and ten ignored. Formatting, Clippy with warnings denied, lint and type checks passed.

### C3 · Attachments and notebook creation

External attachments carry the same grant in a size-limited header. The native command refuses malformed and duplicate headers. SQLite rechecks live membership inside the file insertion transaction. The clipper keeps its pairing and ownership flow and manual imports have no external notebook requirement. Creating a child notebook rechecks the parent in the worker and in each corresponding native write. Top-level creation still requires no parent.

Tests reproduced a revoked parent during insertion planning and missing upload grants. Verified a revoked file write leaves no file and a refused child leaves no notebook. The final run passed 9,103 fast tests, 1,906 Rust library tests with ten ignored, native main-thread integration, Clippy, formatting, lint and type checks. Native device interaction remains open alongside R2. Multi-step external edits can still partially complete. A1 needs to account for those outcomes.

### K1 · Task markers shared by search and indexing

Rust and TypeScript task search now use reusable line visitors. The shared 18-case Markdown fixture defines every task's text, checked state and mark position in editor UTF-16 units, including duplicate labels, emoji, CRLF, front matter, fenced code, HTML and footnotes. The native parser keeps byte positions into the original body. The contract test converts each to editor coordinates and compares every occurrence. The position is valid for that revision only. Indexed references still need a note ID, version check and stale-row fallback before navigation or edits.

All 157 focused TypeScript tests and three native search and marker tests passed. Formatting, type checks, lint and Clippy passed. No migration is included in this slice.

### K1 · Durable task index and scoped search

Migration 35 adds derived task rows keyed by note ID and UTF-16 mark offset. Body changes and trash or purge remove old rows inside the originating transaction. A durable FIFO queue feeds the same budgeted worker as full-text search. Notes over 2 MiB or 2,048 tasks remain searchable through the live Markdown predicate. Pending notes use the same fallback, so querying a task does not require draining the queue. The ordinary notebook, tag, status, rank and negation conditions still apply. Library Health counts outstanding notes once across both queues. Search repair rebuilds both indexes in one transaction.

Verified v34 migration, restart, edit, scope, purge, restoration, one-note budget, dense-note fallback and rollback of an injected repair failure. Disabling the Markdown predicate after catch-up still returned the matching tasks. All 9,104 fast tests and 1,910 Rust library tests passed, with ten ignored. Main-thread checks, Clippy, lint, formatting and type checks passed.

The debug 100k fixture has a task in every note. The short task query with no hits took 474 ms pending and 173 ms indexed. All 100,000 rows were indexed. Combined catch-up took 9.47 s and repair 4.00 s, up from the earlier full-text-only 7.54 s and 2.23 s. The database grew from 108.3 to 117.6 MB. Ordinary search p95 was 20.34 ms. These costs are local measurements and the fixture is intentionally dense.

### K1 · Versioned task hits and link repair

Positive task queries now return the first matching checkbox and its checked state. The offset counts UTF-16 code units to the mark between the brackets in the original Markdown. Cached rows and live fallback both check the note revision. Two identical excerpts at different positions no longer reuse a stale list row. AI, HTTP and MCP search show the matched line and include the local body version. Clients can read the same note on the same device to verify the version and mark. A position is invalid after a body change and cannot serve as a cross-device identifier or a write grant.

Search repair also rebuilds the existing links table from Markdown in the same transaction as full-text and task repair. The shared examples cover duplicates, embedded and unresolved links, code, front matter, invalid IDs and Unicode boundaries. A native test injects an insert failure, checks rollback, repeats repair and checks that graph and backlink results exclude trashed and template sources while their stored links survive. Normal saves still maintain links in their original transaction.

K1 remains open for typed property indexing, source locations for links and properties, and further integration with queries and graph navigation. Global task navigation and saved views remain in K2.

All 9,108 fast tests and 1,912 Rust library tests passed, with ten ignored. Native main-thread checks, formatting, lint, type checks and Clippy passed. No new migration was required for this slice.

### K1 · Scoped link queries and source offsets

The link qualifier accepts a target UUIDv7 or copied note URI. It filters the indexed sources before limiting results. It never looks up a destination or implies read access to it. A deleted or unknown destination still matches its literal URI in an allowed source. Negative queries, alternatives, workspace restrictions, saved searches and graph filtering use the same condition. Summary-only sidebar counts defer to storage for link predicates. Search results can include the UTF-16 offset of the first valid URI in that source revision. As with task positions, re-read the source and verify the local body version before using it.

Tests cover malformed prefixes, duplicate links after emoji, unresolved targets, edits, templates, hidden sources and destinations, negative queries, graph-only filters and combinations with tasks. SQLite, the memory adapter, native storage, HTTP and MCP are covered.

All 9,112 fast and 1,914 Rust library tests passed, ten ignored. Native main-thread checks, Clippy, type checks, formatting and lint passed.

### K1 · Typed properties and exact front matter boundaries

Each note service now keeps a bounded, in-memory index of immutable table properties. It compares the requested front matter with the current editor or SQLite head on every read, including unsaved changes. A body-only edit can reuse the same parsed values. The index holds at most 10,000 heads and 1,048,576 UTF-16 units of source text, discards older entries and rebuilds on demand. It is never serialized or synced. The table worker and the external read API share the YAML decoder. An allowed note read can include typed property values and the UTF-16 start of each key in the returned body version. Access and revision are checked after parsing.

A regression test reproduced a truncated YAML line looking like a closing fence exactly at character 8,192. SQLite now reports whether the last line continues. Live, stored and external reads use the same code point limit. Checked repeated keys, lists, CRLF and astral offsets, malformed documents, field exclusions, cache eviction, unsaved edits, external writes and removed front matter. All three 10,000-note table benchmarks passed. Every one of the 5,000 property rows was reused across three repeated reads within the existing 800 ms median budget.

The index currently serves requested note IDs. K1 still needs a property predicate that runs before result limits across library, graph and scoped external searches. Avoid scanning ungranted bodies or parsing YAML with divergent rules.

One fast test was skipped during the concurrent Rust build. The isolated repeat passed all 9,120 fast tests. All 1,914 Rust library tests passed with ten ignored. Native main-thread checks, Clippy, formatting, lint and type checks passed.

### K1 · Property filters across the library

The library, graph, saved searches, HTTP and MCP now share the table's property decoder and index. A property query matches key presence or an exact scalar or list item. Native SQLite applies the source scope and all other conditions first. The core reads ranked pages of up to 201 sources, checks their bounded heads and keeps paging until the requested number of matches survives. A changed revision or notebook invalidates the head. External searches narrow their original grants before reading heads, after reading them and before returning results. Positive hits can carry the YAML key offset and local revision. Embedding suggestions are disabled for this predicate because they cannot enforce it.

Verified matches past a full candidate page, order across pages, duplicate YAML keys, task combinations, lists, negative and alternative clauses, saved counts, graph scope, a concurrent edit, denied notebooks and revocation during the read. All 9,123 fast tests and 1,916 Rust library tests passed, ten ignored. Native main-thread checks, Clippy, formatting, lint and type checks passed. All four 10,000-note table benchmarks passed, including a whole-library miss within the existing 800 ms median read budget on the SQLite test adapter.

The property index is bounded and rebuilt lazily per storage instance. Deep queries may need multiple native round trips. Pages do not share a snapshot, so a concurrent reorder can cause a temporary omission until the next search. No new database migration is needed.

### K2 · Saved queries for task states

Search and saved views accept `has:task`, `has:todo` and `has:done` without a keyword. A note can have both checked and unchecked tasks. Conditions combine with exclusions and the existing notebook, property and graph filters. A keyword condition takes precedence when selecting a source position for a combined search. The syntax keeps `task:*` literal. Native storage validates the three state codes and uses the existing task index or its live Markdown fallback.

A two-device test with temporary SQLite libraries and a local test relay synced a saved view, checked a box on the second device, changed a property on the first and verified the restored result and new source offset after another sync and engine restart. This is software integration coverage. The dedicated per-task view, navigation and device UI verification remain open.

All 9,125 fast tests and 1,917 Rust library tests passed, ten ignored. Native main-thread checks, Clippy, formatting, lint and type checks passed.

### K2 · Indexed task rows

The main window can ask the worker for up to 200 individual tasks and an overflow flag. The query applies workspace descendants and excludes templates and trash before reading positions. SQLite reads the index in source order and falls back to live Markdown for pending or overflowing notes. Labels stop at 160 Unicode code points. The worker checks the source revision and notebook again before returning rows. A concurrent change can still omit a row until refresh.

Verified duplicate labels, fenced examples, Unicode offsets, source moves, edits, state filters, clipping, task limits and navigation revalidation. All 9,128 fast tests and 1,918 Rust library tests passed, ten ignored. Native main-thread checks, Clippy, formatting, lint and type checks passed. Window integration and device checks remain open.

### K2 · Mac task list and editor navigation

The Mac Command Palette now offers Show Tasks. The sheet follows the current workspace, starts on open tasks and switches to completed or all tasks. It refreshes on list reloads, ignores stale responses, reports the 200-row limit and allows retry after read failures. Choosing a row opens the source note and switches Preview to the last editor mode. The jump waits for the editor, reads the stored version because local saves only update dates in the list, then checks the live checkbox at the requested offset. A changed source can open without moving the cursor.

Verified the dialog in a DOM harness with out-of-order reads, workspace changes, live refresh, failure and retry. The jump test checks duplicate task labels, delayed editor readiness, stale revisions and later navigation. All 9,132 fast tests passed. Formatting, lint, types, generated Apple and Rust catalogs and the in-memory UI build passed. Vite warned about large chunks. Browser and native device interaction still need verification. The generated Apple strings do not add an iPhone task screen.

### A1 · Reviewed Markdown batches in the core

The AI service can prepare an in-memory proposal covering up to 50 different notes. Patch inputs and the combined original and proposed Markdown each have a 1 MiB budget. The preview contains folded line diffs. One-shot approval binds the initiating writer, note IDs, notebook grants, revisions and exact replacement bodies. The existing native grant check and compare-and-set still guard each write. A lost race stops that item before normal merge retries. Other items proceed and receive independent outcomes. Undo reverses only successful writes and requires the exact post-write revision and restored text.

Six new tests against temporary SQLite libraries cover preview without writes, actor and patch snapshots, cancellation, duplicate submission, limits, partial failure, stale approvals, compare-and-set races, later human edits and access revoked and restored during preview or before approval. All 9,138 fast tests passed, along with formatting, lint and type checks. Proposals and receipts are currently private to the core. The host, review UI, external entry points and operation history still need integration.

### A1 · Main worker review lifecycle

The primary worker now owns one pending proposal and the latest successful batch undo. Both expire after five minutes. Only review data crosses the worker boundary. The worker flushes held notes before staging, approval and undo, checks cancellation and expiry after the flush, and leaves a failed preflight available for retry. It retains up to 100 session receipts with actor, action time, notebook and note IDs, affected revisions, write IDs and outcomes. Receipts omit Markdown, diffs and titles. Restarting the worker clears this history and the pending actions.

Six worker lifecycle tests cover concurrent requests, retries, wrong IDs, cancellation while saving, expiration, history size and idle cleanup. All 9,144 fast tests passed. Formatting, lint and type checks passed. No external route can approve a batch. A1 still needs the local review interface, HTTP and MCP proposal submission, end-to-end access and restore checks, and a decision on history retention beyond the session.

### A1 · Local approval from HTTP and MCP

The write-scoped HTTP endpoint `POST /v1/proposals` and MCP tool `propose_edits` stage Markdown patches. Rust validates distinct note IDs, patch counts and byte limits before dispatch. The caller receives only an ID and pending status. Approval and undo are local actions. Existing single-note editing tools still apply changes directly.

The primary Mac window displays a localized review sheet with the actor, notebook, note title and paged line diff. It focuses Cancel on entry. Approval and undo pass through the restore fence, report per-note outcomes and refresh only the notes written. Unattended previews expire after five minutes. Session receipts remain in memory to avoid persisting a second copy of authorship metadata.

Verified read-only token and licence refusal, malformed requests, shared HTTP fixtures, MCP tool dispatch and manifest, cancellation, restore blocking, exact changed IDs, duplicate titles and review expiration. A worker test exercises the real HTTP dispatcher, framed temporary SQLite storage, approval, undo, revoked grants and secondary-window refusal with a test Comlink endpoint. The DOM and worker tests do not exercise a packaged application. A1 remains open for outcome tracking on existing multi-step direct edits.

All 1,919 Rust library tests passed with ten ignored. Native main-thread checks, Clippy, formatting, lint, type checks and generated catalog checks passed. A concurrent Homebrew upgrade interrupted an early fast run when the Node executable lost two dynamic libraries. Node recovered after the upgrade. Both subsequent full runs passed 9,150 of 9,151 tests, each skipping one different card preview timing check under load. Two isolated runs passed all 22 card preview tests, including both timing checks. The in-memory Vite build passed with a chunk size warning.

### V1 · Apple test build

Xcode 27.3 successfully built the DevotScreens test host and tests from a temporary copy for a generic iOS simulator with signing disabled. The build emitted existing Swift warnings including concurrency annotations and deprecated APIs. The simulator SDK is installed, but CoreSimulator reported no runtimes or devices. No simulator tests ran and no simulator runtime was installed. Native device acceptance remains open.

### A1 · Direct operation receipts and partial completion

The main worker records direct HTTP and MCP writes alongside local approval and undo results. Each direct call gets its own writer and storage observer. A failed save of pending editor changes blocks a new external mutation. A body or metadata commit records the actual input and next revision, note and notebook IDs. File, notebook, tag, association and cleanup steps are recorded only after storage acknowledges them. The worker sends a dedicated invalidation if the call fails after committing a step, so the originating editor sees the same saved changes as other windows. An error before any commit does not cause that reload.

Show Agent Activity in the primary Mac window displays the most recent 100 session entries. Names resolve against the current library. Receipts keep the writer identity, IDs, outcomes and error codes but no note titles, body text, filenames or tag names. They clear on worker restart. The view is a snapshot on open. Calls rejected before reaching the worker do not appear. This is a local review aid, not a durable audit trail.

Temporary SQLite tests force a tag association failure after a successful body and tag save, merge that body into a held editor, distinguish revoked access from partial writes and exercise moves, attachments and a failed local flush followed by a successful retry. All 9,157 fast tests passed across 778 files. Formatting, lint, type checks, generated catalog checks and the in-memory UI build passed. Vite reported large chunks.

### K2 and A1 · Browser acceptance

Used ego-browser on a fresh loopback origin serving the in-memory build. The second of two identically named tasks opened the fourth Markdown line after an emoji. A new task appended while the sheet was open appeared immediately. Switching to completed tasks showed only the checked item. Previous temporary two-device tests covered saved searches, sync and restart.

The simulated HTTP event returned only the pending ID and status. The review sheet focused Cancel and showed the source notebook, note and diff. Approval changed the stored Markdown and Undo restored it. A second proposal followed by a separate append reported a conflict and preserved the append. Show Agent Activity displayed the six corresponding results including the conflicted revision. Closed the test space and stopped the server. Native sockets and the browser event path were verified separately. Packaged native interaction remains part of V1.

### R2 · Concurrent imports during quit and restore

Reproduced early acknowledgement when the last import finished while another file was still being written. A worker now waits for every active folder or converted import to finish or reach its own file boundary. Quit and restore hold imports independently, so cancelling either leaves the other pause intact. A new pause immediately after release is checked again before work resumes. Repeated stop requests share one drain and new imports receive E_STORAGE_BUSY until it ends.

All six new regressions failed before the changes. The 50 focused worker, session and backup tests passed after the fix, along with formatting, lint, type and Swift literal checks. The packaged multi-window restore check remains open.

### R2 and C3 · Native integration and command permissions

The first native run failed with E_COMMAND_FAILED. Three registered Rust handlers were missing from the Tauri command manifest. Health and attachment retry now have main-window grants. Revision sampling has grants in both main and detached note windows. Two policy checks failed before the fix and passed after it. They compare registered handlers to the build manifest and verify the window scopes of these three commands.

Run `node scripts/smoke/restore/run.mjs` on macOS with Node 24 and the Cargo dependencies cached. The harness embeds a test page in a disposable Tauri debug host with a separate identifier, two nonpersistent WebKit windows, the production worker splitting rules, real core workers, native backup commands and temporary SQLite. Only the test copy adds a coordination command. The host omits normal startup and uses an in-memory file source. It changes the test process's lock state directly without biometric prompts. All three IPC calls returned E_APP_LOCKED while locked and succeeded after unlock.

With the peer reading the first of two files, the primary requested a restore. The peer finished one file, paused before the second and terminated its worker before voting. The reloaded peer and the caller observed the empty snapshot. The safety copy contained exactly the first body. Both databases passed integrity checks. The clean offline build and run passed. This exercises native event delivery, IPC permissions and the copy boundary. It does not exercise the signed distribution, file chooser or system authentication.

Rust formatting, Clippy with warnings denied, 1,919 library tests and the macOS main-thread checks passed. Ten Rust tests were ignored in the default suite. A fast policy check caught the hand-written zero-delay timer in a new restore test. The test now uses the common sleep helper. All 30 focused policy and pause checks passed.

### C3 · Apple runtime acceptance

No iOS simulator runtime was installed. In a disposable copy of the same XcodeGen test host, enabled SUPPORTS_MACCATALYST on the two test targets and built for the local Mac Catalyst destination with ad hoc signing. Ran AppLockTests, ProGateTests, MessageTests, AiDraftsTests and LicencePaneModelTests with test-without-building and parallel testing disabled. All 32 passed. This covers stale authentication replies, foreground transitions, licence gating, bridge fixtures and provider settings using test data. The host emitted system service warnings. The previously compiled iOS simulator target and this Mac run do not verify physical iPhone biometrics, real purchases, iCloud or a production provider.

### V1 · Final verification on the MacBook Pro

The 5 MB live preview edit failed its 30 ms budget at 34.43 ms in the full run and 31.13 ms serially. A focused regression reproduced the indentation scan of the entire note after a one-character edit. Reuse the previous task count only for unchanged pieces with the same incoming fence. A changed piece with ambiguous indentation still triggers whole-document parsing for list context. The new regression, 3,750 randomized edits compared with a full parse and the existing performance checks passed. The 5 MB median was 20.8 ms in the focused run and 20.2 ms in the final full run. The sparse Yjs edit growth check passed at 3.25 against a limit of 9. No budgets changed.

- Vitest passed 9,166 fast tests, 29 build checks and 148 performance tests in one 253 s run. Four optional measurements stayed disabled by default (large-note report, legacy FTS migration and two purge reports). No default timing check was skipped.
- The 1,000 agent edits with 100 concurrent owner insertions converged in 296 ms. The per-edit p95 was 0.41 ms. The temporary 1,000-note initial sync took 253 ms to push and 595 ms to pull. Both queues settled.
- Ran both opted-in Rust measurements separately from Vitest. The 100,000-note debug fixture took 2.64 s to seed, 8.93 s over 159 slices to index and 3.81 s to rebuild. Listing took 154 ms. Search p50/p95 was 17.23/18.52 ms. A short task miss took 465 ms pending and 170 ms indexed. Preparing all sync records took 4.06 s. The database was 117,641,216 bytes and WAL was 67,108,864 bytes. The 1,000 attachments with 100 distinct inputs drained in 251 passes over 1.51 s using the fake reader. Together the two measurements took 23.41 s wall time with 66,256,896 bytes peak RSS.
- Formatting, lint, TypeScript projects, Swift literal checks, generated tokens, icons and Apple and Rust catalogs passed. The Rust suite and native window and Swift runtime results are recorded above. Reviewed the branch diff from 630dc16c including migration invalidation, write preconditions, restore voting, capability grants, worker boundaries and the session-only review history. The detached note window's exact permission list now includes only the additional revision sample it consumes. The other two grants remain main-only. The whitespace check passed.

UI acceptance used the in-memory browser scenarios above and the isolated Tauri host. The full Playwright suite was not run under the browser workflow for this workspace. No production library, cloud account, paid provider or signed release was used. Physical iPhone and signed distribution checks remain release-environment limits. All changes are local to codex/library-reliability.
