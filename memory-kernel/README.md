# Devot Memory Kernel · Stage 2 handoff

Synthetic Rust library. Nothing here runs inside the app. Never pass real
notes, user keys or existing databases. See [ADR 002](ADR-002.md) for the
authority, storage decision, privacy matrix and outstanding gates.

## Replay

Use Rust 1.99.0 and a native C toolchain. From the repo root:

```sh
cd memory-kernel
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

After fetching the pinned dependencies these commands can run offline.
The executable bridge example is [tests/authority.rs](tests/authority.rs).
The owner opens a temporary encrypted file, puts revisions, registers
claims with exact supports, grants an audience access and binds it.
Only Reader.search(version, query) belongs on the consumer side.
Results identify the claim and exact supports. No NSH bridge, IPC route,
credential verifier, plugin or model runs in this step.

## Provenance

- Stack on #1375, branch `codex/cloud-rewrite-20261231-nsh-vault`
  at `d1a0a6c35bf10fc5eb11cbfc2deda7f15c66846a`, rechecked before submission.
  This branch is `codex/cloud-rewrite-20261231-kernel`.
- Local code `cd34b13a59e0d2982755cf0fb7fea7f7c3b4f99c`
  maps to GitHub `1c0a3c0823e94e5cb274a5c6303ea25dad0d17a8`
  with tree `cbd9de402fa95561a1aec8d75a8b8705857e5da7`.
  Read the draft head for the final docs-only commit.
- Paths under memory-kernel only: Cargo.toml, Cargo.lock and .gitignore,
  src/lib.rs, src/schema.sql, tests/authority.rs, README.md and ADR-002.md.
  No shipping dependencies, schema, signing or release changes.
- Review after Stage 1. Keep draft. If its base moves, compare both heads
  before restacking and repeat tests. No production migration or merge.

## Linux evidence, 2026-12-31

Integration tests initially failed to compile without Kernel and Audience,
then again before independent withdrawal existed. Final fmt, locked offline
Clippy with warnings denied and locked offline Cargo tests passed. Five
integration tests cover wrong key, marker scan, second writer including a
child process, reopen, stale CAS, retry, multi-source invalidation, rollback,
independent withdrawal, revoked approvals, version and audience boundaries.
Expected SQLCipher authentication errors on stderr come from the wrong-key test.

Root pnpm format, lint and typecheck passed. Root pnpm test:fast failed
one test (10,328 passed, 42 skipped). The unchanged long-note reparse at
src/renderer/src/editor/markdown.test.ts:581 took 5,343 ms and 5,218 ms
isolated against 5,000 ms. No threshold changed. The separate src-tauri
fmt check passed. Legacy offline Clippy and tests stopped at uncached
aes-gcm. WebKitGTK development files and Apple tooling were unavailable.
Run those gates on the supported host. Repository CI does not substitute
for the independent Cargo checks. No signed Mac or product encryption claim.
