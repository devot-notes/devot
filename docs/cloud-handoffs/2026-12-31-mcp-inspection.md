# Devot Notes MCP inspection · 2026-12-31

Branch `codex/cloud-curation-mcp-20261231` starts at verified main
`941b3fae06701fbd4904b53f16d0c66efaa5ea28`. GitHub implementation
`5df2a17c0a644f08d2281c40ba45c5717ec7f766` (local
`fd2b72f191c97f9ede3a2d3622179d497cd9257c`, identical tree
`3b1b4341f92a81ff2e801574a4283a23a6ebadd5`) adds only
`experiments/mcp-inspect/{Cargo.toml,Cargo.lock,main.rs,tests/stdio.rs,Dockerfile,.gitignore}`.
The first handoff is GitHub commit `db555cd189366a74021c37d33d5d115aa5dc4ead`. No dependency on the sync trial. Recheck
catalog and limit parity after any rebase. No shipping files, glama.json,
permissions, license, release configuration or client install instructions
changed.

[Listing](https://glama.ai/mcp/servers/devot-notes/devot) has no deployable
release. The [badge](https://glama.ai/mcp/servers/devot-notes/devot/badges/score.svg)
describes maintenance A only. Quality remains ungraded. The automation on
[PR 21909](https://github.com/punkpeye/awesome-mcp-servers/pull/21909)
requires a quality score. Do not report success based on this local build.

## Boundary

The actual macOS bridge (src-tauri/src/mcp_bridge/mod.rs) discovers the
running application and uses local HTTP. This binary imports protocol.rs
and tools.rs by path, including the complete shipping mcp/tools.json.
It replaces the HTTP client with an unconditional refusal. No launcher,
account, owner database, notebook grant, persistent state, listener, external
model, telemetry or network client is linked by the inspector. It neither
reads nor writes any notebook, even one that would normally have access.
Use synthetic arguments exclusively. Production access control is outside
the scope of this test.

The instructions and prerelease version explicitly identify inspection mode.
Every valid invocation returns isError with
`E_MCP_INTROSPECTION_ONLY_REQUIRES_LOCAL_MACOS_APP`. Malformed arguments and
unknown tools retain the bridge errors. Only tools are advertised. Resources
and prompts return method-not-found. Four app limits are mirrored and tested
against shipping declarations. The separate lock pins serde_json 1.0.158
(the app lock is 1.0.157). Do not distribute this as a functional notes MCP.
If grading requires a working remote notes service, leave the gate open.

## Local validation

Run in a clean checkout with Rust 1.99.0.

```sh
cd experiments/mcp-inspect
cargo fetch --locked
cargo fmt --check
cargo clippy --frozen --all-targets -- -D warnings
cargo test --release --frozen
cargo build --release --frozen
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"synthetic","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_notebooks","arguments":{}}}' | target/release/devot-mcp-inspect
```

Linux format and strict Clippy passed. Release tests passed on both x86_64
Linux GNU and musl with `RUSTFLAGS="-C target-feature=+crt-static"` (21
shipping tests and two inspection tests each). For musl add
`--target x86_64-unknown-linux-musl` to cargo test with that target installed.
A live child process with an empty environment answered initialize, initialized
notification without a reply, tools/list (10 exact definitions) and denied
list_notebooks before EOF. Tests also cover every valid tool invocation,
invalid arguments, unknown tool, ping, unsupported optional methods, empty
stderr and absence of a synthetic marker in replies. The host binary is static
PIE. pnpm format, lint and typecheck passed. MCP catalog, launcher and policy
suites passed 614 tests. App cargo fmt passed. App Clippy was blocked by an
uncached aes-gcm offline and this host lacks webkit2gtk-4.1. No Tauri suite,
Mac Keychain or production integration result.

Docker and Podman are unavailable here. On a clean repository export use
only tracked files as context. From root run

```sh
git archive HEAD | docker build -f experiments/mcp-inspect/Dockerfile -t devot-inspect -
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"synthetic","version":"1"}}}' '{"jsonrpc":"2.0","method":"notifications/initialized"}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | docker run --rm -i --read-only --network none --cap-drop ALL --security-opt no-new-privileges devot-inspect
```

The Docker Hub rust:1.99.0-alpine3.24 manifest digest is pinned. The build
fetches locked dependencies before frozen tests. The scratch image contains
only the binary and LICENSE, with numeric non-root user. Supply no secrets,
volumes, ports or credentials. Docker build and Glama acceptance are pending.

## Owner-only decision points

1. Review the [methodology](https://glama.ai/mcp/methodology) and
   [FAQ](https://glama.ai/mcp/faq). GitHub OAuth must confirm repository
   write/admin access. Use the existing listing. Do not submit a duplicate.
2. After code and FSL-1.1-MIT distribution review and eventual availability
   on the default branch, sync the approved SHA in Glama. In Admin → Listing
   disclose Linux inspection only, all calls denied, local Mac required.
   Confirm this treatment is acceptable for the directory. A similar
   [Windows-only example](https://glama.ai/mcp/servers/jeanluyac-sketch/antigravity-computer-use/tree)
   is not an approval for Devot.
3. Under [Admin → Dockerfile](https://glama.ai/mcp/servers/devot-notes/devot/admin/dockerfile)
   supply the exact recipe, repository-root context, stdio CMD /inspect,
   no arguments, environment requirements or placeholders. With explicit
   owner authorization only, Deploy runs a build test. Inspect the transcript,
   all tool annotations, denial behavior and audit findings. Do not configure
   a hosted connector or submit user data.
4. Stop there. The [release guide](https://glama.ai/blog/2026-03-15-how-to-make-a-release)
   makes Make Release and Create & Publish Release separate actions.
   Publishing creates a deployable artifact and requires another decision.
   Recheck the [quality page](https://glama.ai/mcp/servers/devot-notes/devot/score)
   and badge description. If still ungraded, record the condition and leave
   the external PR alone. No account, admin change, build submission, release,
   contact or external comment was made.

The independent full pnpm test:fast run passed 10,327 tests with 42 skipped
in 216.51 s. Keep this review separate from any owner decision on publication.

## Follow-up verification

The standalone pull request workflow in .github/workflows/mcp-inspect.yml
runs on changes under experiments/mcp-inspect only. It builds the pinned
Dockerfile from tracked sources, prints the local image ID and uses
check_stdio.py to talk to the container over stdin and stdout with no
network, volumes, secrets, capabilities or writeable root. No image leaves
the runner. The script rejected an empty process and passed against the
local static musl inspector. For the separate container result check the
MCP container inspection run on the exact PR head before claiming success.
Neither result is evidence of a Glama quality score.
