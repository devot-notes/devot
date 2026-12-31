use serde_json::{Value, json};
use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn limits_follow_shipping_declarations() {
    let local = include_str!("../main.rs");
    for (source, names) in [
        (
            include_str!("../../../src-tauri/src/http_api/routes.rs"),
            ["MAX_MARKDOWN_BYTES", "MAX_CLIENT_NAME_CHARS"],
        ),
        (
            include_str!("../../../src-tauri/src/storage/records.rs"),
            ["MAX_TITLE_CHARS", "MAX_BODY_BYTES"],
        ),
    ] {
        for name in names {
            let prefix = format!("pub const {name}:");
            let declaration = source
                .lines()
                .map(str::trim)
                .find(|s| s.starts_with(&prefix))
                .unwrap();
            assert!(
                local.lines().any(|s| s.trim() == declaration),
                "Inspect changed {name}"
            );
        }
    }
}

#[test]
fn stdio_lists_the_exact_catalog_and_cannot_read_or_write() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_devot-mcp-inspect"))
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut send = |id: u32, method: &str, params: Value| {
        writeln!(
            input,
            "{}",
            json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})
        )
        .unwrap();
        if method == "initialize" {
            writeln!(
                input,
                "{}",
                json!({"jsonrpc":"2.0","method":"notifications/initialized"})
            )
            .unwrap();
        }
    };
    send(
        1,
        "initialize",
        json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"synthetic","version":"1"}}),
    );
    send(2, "tools/list", json!({}));
    send(3, "ping", json!({}));
    send(4, "resources/list", json!({}));
    send(5, "prompts/list", json!({}));
    let marker = "PRIVATE_FIXTURE_NEVER_ECHO";
    let calls = [
        ("list_notebooks", json!({})),
        ("list_tags", json!({})),
        ("search_notes", json!({"query":marker})),
        ("read_note", json!({"id":marker})),
        (
            "create_note",
            json!({"notebook":marker,"title":marker,"markdown":marker}),
        ),
        ("update_note", json!({"id":marker,"title":marker})),
        ("append_to_note", json!({"id":marker,"text":marker})),
        (
            "propose_edits",
            json!({"edits":[{"id":marker,"patches":[{"find":"a","replace":marker}]}]}),
        ),
        ("trash_note", json!({"id":marker})),
        ("create_notebook", json!({"name":marker})),
    ];
    for (i, (name, args)) in calls.iter().enumerate() {
        send(
            i as u32 + 10,
            "tools/call",
            json!({"name":name,"arguments":args}),
        );
    }
    send(6, "tools/call", json!({"name":"read_note","arguments":{}}));
    send(7, "tools/call", json!({"name":"unknown"}));
    drop(input);
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success() && output.stderr.is_empty());
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(!text.contains(marker));
    let replies: Vec<Value> = text
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(replies.len(), calls.len() + 7);
    let get = |id: usize| replies.iter().find(|m| m["id"] == id).unwrap();
    let intro = &get(1)["result"];
    assert_eq!(intro["protocolVersion"], "2025-06-18");
    assert_eq!(intro["serverInfo"]["name"], "devot");
    assert!(
        intro["instructions"]
            .as_str()
            .unwrap()
            .starts_with("Introspection only.")
    );
    let expected: Vec<Value> =
        serde_json::from_str(include_str!("../../../src-tauri/mcp/tools.json")).unwrap();
    assert_eq!(expected.len(), calls.len());
    assert_eq!(get(2)["result"]["tools"], json!(expected));
    assert_eq!(get(3)["result"], json!({}));
    for id in [4, 5] {
        assert_eq!(get(id)["error"]["code"], -32601);
    }
    let check = |id, code: &str| {
        let r = &get(id)["result"];
        assert_eq!(r["isError"], true);
        assert!(
            r["content"][0]["text"].as_str().unwrap().starts_with(code),
            "response {id}"
        );
    };
    check(6, "E_MCP_ARGS_INVALID:");
    check(7, "E_MCP_TOOL_UNKNOWN:");
    for (i, (name, _)) in calls.iter().enumerate() {
        assert!(expected.iter().any(|t| t["name"] == *name));
        check(i + 10, "E_MCP_INTROSPECTION_ONLY_REQUIRES_LOCAL_MACOS_APP:");
    }
}
