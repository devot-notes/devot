# MCP write consent · January 2027

## Review coordinates

- Repository devot-notes/devot, branch `codex/devot-mcp-consent-202701`. Starting and checked base `main` at `941b3fae06701fbd4904b53f16d0c66efaa5ea28`.
- Implementation commit on GitHub `7aa24c6f6bafd056d92c3ac626ebabc15dc24a11` corresponds to local checkpoint `71308479abea4b880d82ebf9d0f0921290e3e2b9`. Verified identical Git tree `44fe01c3addd2585f7a6200643c70bd29f7a88a7`. The child commit adds only this handoff. Use the PR head for CI.
- No equivalent change was visible on the checked branches. Compare any unpublished QA diff before integration. Keep #1377 (dependency audit) independent. Review that patch first, then refresh this branch and recheck the final head. Leave the offline sync, inspection and experimental PRs alone.

## Policy and boundaries

Connecting or reconnecting only enables the bridge. Settings is the owner path for granting write access to all connected MCP tools, restricted to allowed notebooks. The grant survives reconnect and restart until the owner chooses Read Only. Disabling access blocks calls and retains the chosen scope for re-enabling.

Old builds also wrote `readWrite` automatically. That value alone cannot prove consent, even for people who deliberately selected it. On upgrade they must select **Settings → Integrations → AI Tools → Access → Read and Write** once. Communicate this before release. Only an exact `readWrite` plus boolean `writeAccessAllowed: true` restores writes. Reading valid legacy files does not rewrite them. Changing to Read Only removes the marker. Other keys, background startup, notebook choices and independent HTTP API settings are preserved. No note migration or token rotation. The file trusts the local OS user. Older binaries ignore the new marker, so turn off MCP before any downgrade.

## Files and tests

- `src-tauri/src/http_api/{mcp_access,mod,tests}.rs` — fail closed, serialize enable-only updates with Settings, test disk reload and exercise the Unix socket with the existing synthetic dispatcher.
- `src/renderer/src/settings/{IntegrationsSection,queuedSaves.test}.tsx`, `src/renderer/src/i18n/{en,zh-Hans}/integrations.ts` and `src-tauri/apple/DevotScreens/Sources/DevotScreens/Generated/{Strings.swift,Localizable.xcstrings}` — read-only fallback, bilingual explanation and regenerated catalog.
- `tests/core/http-api.test.ts`, `tests/ui/{fixtures,settings.spec}.ts` — notebook boundary, revocation and separate Settings opt-in.

Linux, synthetic fixtures only. The old implementation failed the new first-connect and unknown-field preservation checks. A temporary isolated crate importing the actual atomic file, settings file, token and MCP access modules passed 52 tests including 21 MCP tests after the change. This excludes Tauri and the socket integration. Its standalone Clippy check reported unused platform code. The repository's `cargo fmt --check` passed. Local full app Clippy was blocked by an uncached aes-gcm dependency offline and the machine lacks WebKitGTK development files. Require the normal Rust Clippy and cargo test jobs, including `first_connect_and_reconnect_allow_reads_but_require_settings_for_writes`.

- Passed frozen install with scripts disabled, `pnpm format`, `pnpm lint`, `pnpm i18n:apple:check`, `pnpm typecheck`.
- Passed 44 tests via `pnpm test:fast tests/core/http-api.test.ts src/renderer/src/settings/queuedSaves.test.tsx tests/core/mcp-tools.test.ts`.
- Passed 9 via `DEVOT_UI_WORKERS=1 pnpm test:ui tests/ui/settings.spec.ts --project=webkit -g 'AI Tools|MCP|Claude Code'` using the test host. This exercises Settings with a fixture bridge.
- Full `pnpm test:fast` finished with 10,325 passed, 44 skipped and 1 failed. The unrelated existing many-edit Markdown tree test in `src/renderer/src/editor/markdown.test.ts` took 6803 ms against the unchanged 5000 ms timeout during concurrent checks. In isolation that file passed 66 tests and failed the same test at 5571 ms. No editor changes. Require green CI.

## Mac mini acceptance before approval

Use a throwaway profile with one allowed notebook and one private notebook. Do not attach real client logs, notes, keys or tokens.

1. Connect from the actual client setup UI, check Read Only, list and read an allowed note. Creating or editing must be denied (`E_HTTP_READ_ONLY`). Confirm private notes are invisible.
2. Reconnect, restart and repeat. Try legacy files with absent, invalid and unmarked readWrite scope. Verify read-only behavior, background choice and other settings. Verify a valid legacy file is byte-identical after merely viewing.
3. Grant Read and Write in Settings. Check an allowed write, no unshared access, then restart and repeat. Revoke while connected. Verify the next write, reconnect and relaunch are read-only. Confirm HTTP API and notebook settings did not change.
4. Capture build, OS, client version and sanitized outcomes. Keep native acceptance, required CI and review open until verified. No release or merge in this checkpoint.
