# Notebook search immediately after a large edit

Tracks #721. Review branch `codex/devot-721-scoped-search` against `a2fc8f11c26ee3caa652cf18bc6ccdb1df98ecd2`. The implementation is `930495e943516fe940a3a8225c49227e773582d0` (tree `48ddea84cbe5b316c6783cec9022de7f2559cb4e`). The following commit only adds this handoff.

## Decision and scope

One large saved note can already be scanned directly while it awaits indexing. A word in a different notebook used to force synchronous indexing even if only one note in the selected tree could match. The additional probe applies only when there is a positive notebook set. All result predicates still run on the original transaction snapshot.

- `src-tauri/src/storage/search.rs` binds one necessary set of notebook IDs. The core already includes child IDs. A global or exclusion-only query keeps the global check.
- `src-tauri/src/storage/search/lone_candidate.sql` checks both text and image hits. Any hit inside the set or a 33rd competing index entry falls back to normal catch-up and ranking. The extra lookup is bounded even for common words. Duplicate hits can only cause earlier fallback.
- `tests/support/sqlite-adapter.ts` runs the same SQL file as Rust. `tests/core/search-catch-up.test.ts` and `src-tauri/src/storage/tests.rs` cover the regression. The storage schema, save path, notebook resolution, result ordering and permissions stay unchanged.

## Equal-load reproduction

Use `sampleNote` in `scripts/bench/fixtures.ts` with 100000, 1000000 and 5000000 byte targets. In a temporary SQLite adapter through the storage wire codec, create one note in Work and one in Other. The latter contains `Weekly planninx` in control A or `Weekly planning` in B. Flush and catch up. Append `\nA small edited line.` via Yjs, apply and flush. With exactly one stale row, time `notes.search('planning', { bookId: work, filter: null })`, drain separately, then repeat with the warm index and a fresh service over that index. Undo the append outside timing, flush, reindex and repeat. Check saved bytes, IDs, notebook, title, excerpt, count, global results and pending rows.

Linux x64, AMD EPYC 9V74, 9 available CPUs, Node 24.24.0, SQLite 3.53.4. Two processes per revision with 30 samples per arm and size in each. Alternate ABBA and BAAB within revisions. Run baseline before candidate. Exclude one warmup per arm, process and size. The first query follows a save on an open database. Neither a cold disk nor app startup was timed.

First result in ms, nearest-rank p50/p95. SD is the population standard deviation of first-result time.

| Initial bytes | Arm |          Main |   Candidate | SD main → candidate | Pending after first, out of 60 |
| ------------: | --- | ------------: | ----------: | ------------------: | -----------------------------: |
|       102,944 | A   |     4.87/5.90 |   4.91/5.54 |         0.72 → 0.71 |                          0 → 0 |
|       102,944 | B   |     4.88/5.80 |   4.92/6.38 |         0.78 → 0.75 |                          0 → 0 |
|     1,024,200 | A   |     2.60/6.66 |   2.54/5.93 |         2.71 → 1.28 |                        60 → 60 |
|     1,024,200 | B   |   40.04/48.39 |   2.61/6.73 |        14.42 → 1.23 |                         0 → 60 |
|     5,149,729 | A   |   14.15/23.82 | 14.05/25.71 |         5.38 → 8.67 |                        60 → 60 |
|     5,149,729 | B   | 237.95/312.41 | 15.49/22.50 |        38.34 → 8.42 |                         0 → 60 |

Both large B cases improved in all 60 matched trials each. For the largest B, process medians were 231.50 and 246.19 ms on main and 14.70 and 16.51 ms on the candidate. Across all sizes, the 360 measured pairs and 12 warmup pairs matched on input bytes and result hashes.

**Cost moves to idle.** The largest B still took 221.21/252.69 ms to drain. First plus drain was 237.95/312.42 → 235.68/265.37 ms. Warm repeats were slower at 2.24/2.77 → 2.67/4.33 ms, and fresh-service repeats on the same index were 1.83/2.54 → 1.96/2.64 ms. The 1 MB B warm median also rose from 0.76 to 1.22 ms. The no-collision 5 MB p95 increased 1.89 ms. These timings support earlier first results only. Recheck repeat searches and idle scheduling under native load before rollout.

## Checks and handoff

The new notebook test first failed on main because no row remained pending. The candidate passes the focused 116 tests, including stale text removal, descendants, text and image competitors, pagination, negative and global filters, and the 32/33 boundary. The existing 1 MB save and search budgets passed unchanged. Format, lint and type checking passed. The fast suite passed 10,331 tests with 42 skipped. The measured adapter subsequently had a local variable renamed for lint, with identical bindings and SQL.

```sh
pnpm exec vitest run tests/core/search-catch-up.test.ts tests/core/search.test.ts
pnpm exec vitest run --project slow tests/core/search-catch-up.bench.test.ts
pnpm format && pnpm lint && pnpm typecheck && pnpm test:fast
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

The Linux measurement exercises NoteService, Yjs, wire conversion and the SQLite test adapter. Cargo and rustfmt were unavailable locally. Require hosted Rust checks, independent review and a native comparison before promotion. On the same Mac, repeat Work searches immediately after saving with Other alternating between the two spellings. Confirm child results, global order and excerpts before and after idle indexing. No schema migration or dependency on another pending PR. Revert the implementation as a unit if native results differ.
