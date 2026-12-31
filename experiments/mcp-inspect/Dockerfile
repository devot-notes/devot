# Repository-root context. Schema inspection only. Never attach a user volume.
FROM rust:1.99.0-alpine3.24@sha256:0cce0a5e0e8ba67b455257a3a02a1d99005f382748789d6464460028810f1627 AS build
WORKDIR /source
COPY src-tauri/src/mcp_bridge/protocol.rs src-tauri/src/mcp_bridge/tools.rs src-tauri/src/mcp_bridge/
COPY src-tauri/mcp/tools.json src-tauri/mcp/
COPY src-tauri/src/http_api/routes.rs src-tauri/src/http_api/
COPY src-tauri/src/storage/records.rs src-tauri/src/storage/
WORKDIR /source/experiments/mcp-inspect
COPY experiments/mcp-inspect/Cargo.toml experiments/mcp-inspect/Cargo.lock experiments/mcp-inspect/main.rs ./
COPY experiments/mcp-inspect/tests/stdio.rs tests/
RUN cargo fetch --locked
ENV RUSTFLAGS="-C target-feature=+crt-static"
RUN cargo test --release --frozen && cargo build --release --frozen

FROM scratch
COPY LICENSE /LICENSE
COPY --from=build /source/experiments/mcp-inspect/target/release/devot-mcp-inspect /inspect
USER 65532:65532
CMD ["/inspect"]
