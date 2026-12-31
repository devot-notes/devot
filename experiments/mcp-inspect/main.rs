//! Isolated stdio inspection. Do not link the app launcher, Keychain or HTTP client.
use std::sync::{Arc, Mutex};

#[path = "../../src-tauri/src/mcp_bridge/protocol.rs"]
mod protocol;
#[path = "../../src-tauri/src/mcp_bridge/tools.rs"]
pub mod shipping;

mod tools {
    pub use super::shipping::*;
    pub const SERVER_INSTRUCTIONS: &str = "Introspection only. All tool calls are unavailable. To use Devot, run its local macOS bridge with explicit Allow AI Access permissions. Never send notes or credentials to this inspector.";
}

// These are the only constants the bridge imports from the app. The smoke
// test checks the declarations in the shipping sources before running.
mod http_api {
    pub mod routes {
        pub const MAX_MARKDOWN_BYTES: usize = 1024 * 1024;
        pub const MAX_CLIENT_NAME_CHARS: usize = 100;
    }
}
mod storage {
    pub const MAX_TITLE_CHARS: usize = 1_000;
    pub const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;
}

struct Unavailable;
impl tools::Api for Unavailable {
    fn call(&self, _: &tools::ApiRequest) -> Result<serde_json::Value, String> {
        Err("E_MCP_INTROSPECTION_ONLY_REQUIRES_LOCAL_MACOS_APP".into())
    }
}

fn main() {
    protocol::serve(
        std::io::stdin().lock(),
        std::io::stdout(),
        tools::Tools::new(Box::new(Unavailable)),
        Arc::new(Mutex::new(String::new())),
        env!("CARGO_PKG_VERSION"),
        &|_| {},
    );
}
