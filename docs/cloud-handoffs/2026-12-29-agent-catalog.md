# Agent connections and product marks

## Scope

Direct follow-up to the Connect AI guide. No tracking issue is closed. Branch `codex/cloud-swarm-20261229-agent-catalog` starts on the published AI onboarding commit `2baa81400950882a43c3a06588ca3a4820a6d528`, based on main `d3711f196c9391143c10d7dd6f47987c6eb5998f`. Local code checkpoint `e4a892fb80356bf5bdd234a7f8097516ae91c4d5` has tree `a66cefef002b6589fa6bf5aee0945848e9fe1cb0`. GitHub code commit `340e010345cbf1cf7316a780876bfe445a6de563` has the same tree. The next commit records this handoff. Main was unchanged at final verification.

- The native Settings-only allowlist covers [WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide), [CodeBuddy IDE](https://www.codebuddy.cn/docs/ide/User-guide/MCP), [Cursor](https://cursor.com/guides/coding-agent-mcp) and [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/). Devot manages its own entry in the user file, with the existing preview, backup, revision check and refusal of malformed input.
- [QwenWork](https://docs.qwenwork.cn/features/connectors) imports a local stdio entry under `mcpServers`. [VS Code with GitHub Copilot](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) accepts `servers`. [OpenCode](https://opencode.ai/docs/mcp-servers/) uses the copied user-wide CLI command. Only the owner imports or runs it. Clipboard failure leaves access unchanged. The picker grants nothing without confirmation.
- Product marks are bundled from `@lobehub/icons-static-svg@1.107.0` under the existing MIT notice at `design/icons/agent-marks.LICENSE`. WorkBuddy, CodeBuddy, Qwen, Gemini, Claude, Claude Code, Codex and Antigravity have color assets. Cursor, GitHub Copilot, OpenCode and Grok keep monochrome brand artwork. Product trademarks belong to their owners.

## Verification

- Before implementation six new client and icon assertions failed. Final targeted Vitest passed 95/95 across seven files including capability and catalog policy checks. Formatting, lint, TypeScript and regenerated Apple catalog checks passed.
- The actual sidebar and Settings renderer ran on Linux WebKit with synthetic Tauri responses. All 13 Connect AI tests plus three existing Settings tests passed with one worker and zero retries. Checked Chinese rendering with all 11 options and eight local color images. No real client config, Keychain entry, notebook or paid service was used.
- Rust formatting, Clippy on all targets with warnings denied, and the 38 MCP client tests passed on Linux, including user paths, file ownership and merge/remove round trips. The full Rust and web suites were outside the bounded follow-up. The onboarding parent still has unresolved broad regression failures.

## Integration

Land the AI onboarding parent first, or review this branch as a stack. The reading-column branch is independent. Preserve both catalog changes, then regenerate Apple outputs with `pnpm i18n:apple`. No CI rerun or merge. Before queueing, run full repository gates and review independently. On macOS use disposable profiles, test native writes and restoration, inspect existing JSON and Keychain prompts, and verify one real notebook listing per app. Client imports, current version-specific UI labels and server startup are unverified. Treat the copy confirmation as an instruction to complete client setup.

## Changed files

- `design/icons/agent-marks.json`
- `design/icons/agents/antigravity-color.svg`
- `design/icons/agents/claude-color.svg`
- `design/icons/agents/claudecode-color.svg`
- `design/icons/agents/codebuddy-color.svg`
- `design/icons/agents/codex-color.svg`
- `design/icons/agents/gemini-color.svg`
- `design/icons/agents/qwen-color.svg`
- `design/icons/agents/workbuddy-color.svg`
- `src-tauri/apple/DevotScreens/Sources/DevotScreens/Generated/Localizable.xcstrings`
- `src-tauri/apple/DevotScreens/Sources/DevotScreens/Generated/Strings.swift`
- `src-tauri/src/mcp_clients.rs`
- `src/renderer/src/i18n/en/integrations.ts`
- `src/renderer/src/i18n/zh-Hans/integrations.ts`
- `src/renderer/src/icons/ProductMark.tsx`
- `src/renderer/src/settings/AiSetup.tsx`
- `src/renderer/src/settings/IntegrationsSection.tsx`
- `src/renderer/src/settings/aiSetup.css`
- `src/renderer/src/settings/aiSetupState.ts`
- `src/renderer/src/settings/manualAgents.ts`
- `src/renderer/src/settings/mcpConfigs.test.ts`
- `src/renderer/src/settings/mcpConfigs.ts`
- `src/renderer/src/sidebar/AgentIcon.test.tsx`
- `src/renderer/src/sidebar/AgentIcon.tsx`
- `tests/ui/connect-ai.spec.ts`
- `docs/cloud-handoffs/2026-12-29-agent-catalog.md`
