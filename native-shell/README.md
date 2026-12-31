# Devot Lab — phase 1 handoff

**Synthetic fixtures only.** This standalone NSH app edits two Markdown pages
and previews an explicitly authorized local excerpt. The fixture snapshot is
unencrypted. Never import a real profile, use real notes or run multiple writers.
The separate app id and storage key prevent accidental reuse of shipping paths.
Do not merge or deploy this branch.

## Start

With the pinned repository dependencies installed and NSH 0.12.0 on PATH,
from the repository root run

```sh
cd native-shell
export NSH_TSC="$PWD/../node_modules/.bin/tsc"
nsh check
nsh test
nsh build --release -o "$(mktemp -d)"
nsh run --target macos
```

Use a supported desktop with the platform prerequisites for the final command.
Open Orbit via the wiki reference, edit the source and save. Allow the local
preview, verify its page, revision and line number, revoke and reopen. Grants
are transient. On a write error keep any unsaved text before quitting. This
test vault has no export or recovery workflow. No agent can connect externally.

## Branch and scope

- Branch `codex/cloud-rewrite-20261231-nsh-vault`, base `941b3fae06701fbd4904b53f16d0c66efaa5ea28`.
- Local `a5ea3440d95e6ece7dc9a07ff7cbb1aa875ae9dc` maps to GitHub `f49b017a85ab10c4132964ec940c6002ab71522c`.
- Local `c56f4228bf20ecfaab8bdfa5ddbc89f62cf197d0` maps to GitHub `4df1bf3030cc4ee7a13e1f861806d084e4c1ab26`.
- Local `04dbc40fad92ee68a75d4b45b3d88e8dc5664cbc` maps to GitHub `8fa98bfc398929b45153bd76519763442a985e80`.
  The final documentation commit adds this handoff. Read the draft head for
  its SHA. The app is in `native-shell/`. App.tsx, nsh.json, tsconfig.json
  and .gitignore own the shell. vault.ts owns the host and preview capability.
  App.test.tsx and Vault.test.ts exercise both. See ADR-001.md for the roadmap.
- Review this branch independently. No dependency on earlier cloud branches.
  The separate NSH/Yrs experiment at local a2e6404 remains outside the app.
  Reconcile with main before any later work. No local desktop worktree was
  accessed. No core, production dependency, schema, signing or workflow changes.
- The first repository run flagged the missing NSH type coverage. package.json
  now adds tsconfig.nsh.json to the existing typecheck and
  tests/policy/architecture-gates.test.ts registers the additional config.
  native-shell/ci/host.d.ts describes only the small host surface needed for
  offline repository checks. The actual CLI check excludes this surface and
  uses the full official definitions. All five architecture tests passed.
  Reconcile the additive script and config list if main changes them.

## Verification

Linux CLI v0.12.0 (7b4d3a7), official archive checksum verified. The initial
four tests failed against stubs. A fifth regression reproduced cross-note
undo on a shared Editor. Keying it by page fixed that trace. Claim metadata
also had a failing test before implementation. Final NSH type check, all
seven NSH headless tests and local release-mode bundle passed with the
repo compiler. These commands are separate from the root Vitest selection.
The headless harness drives the real NSH TSX entry and Editor with simulated
input and storage. Reopening seeds a new app from the saved test snapshot.

Root format, lint and typecheck passed. Final pnpm test:fast passed
10,327 tests with 42 skipped (864 files passed and 5 skipped, 234.76 s).

Still open: real AppKit, disk recovery and sandbox isolation, Chinese IME,
native undo and accessibility, translated UI, Yjs compatibility, encrypted
storage and backups, cross-process authorization, downstream revocation,
offline network verification, and same-machine latency and memory comparisons.
The in-process port exercises the boundary only. There is no external plugin
or inference broker. Private data must remain out of this prototype.
