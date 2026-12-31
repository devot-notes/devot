"""Run a live, synthetic MCP exchange. Never print child output or tool arguments."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MARKER = "PRIVATE_FIXTURE_NEVER_ECHO"
CALLS = {
    "list_notebooks": {},
    "list_tags": {},
    "search_notes": {"query": MARKER},
    "read_note": {"id": MARKER},
    "create_note": {"notebook": MARKER, "title": MARKER, "markdown": MARKER},
    "update_note": {"id": MARKER, "title": MARKER},
    "append_to_note": {"id": MARKER, "text": MARKER},
    "propose_edits": {"edits": [{"id": MARKER, "patches": [{"find": "a", "replace": MARKER}]}]},
    "trash_note": {"id": MARKER},
    "create_notebook": {"name": MARKER},
}


def require(ok, label):
    if not ok:
        raise SystemExit("Failed: " + label)


def check(child):
    def request(number, method, params):
        packet = {"jsonrpc": "2.0", "method": method, "params": params}
        if number:
            packet["id"] = number
        child.stdin.write(json.dumps(packet) + "\n")
        child.stdin.flush()
        if not number:
            return
        line = child.stdout.readline(1024 * 1024)
        require(line.endswith("\n") and MARKER not in line, method + " framing or leak")
        reply = json.loads(line)
        require(reply["jsonrpc"] == "2.0" and reply["id"] == number and "error" not in reply, method)
        return reply["result"]

    version = "2025-11-25"
    intro = request(1, "initialize", {
        "protocolVersion": version,
        "capabilities": {},
        "clientInfo": {"name": "synthetic", "version": "1"},
    })
    require(intro["protocolVersion"] == version and intro["serverInfo"]["name"] == "devot"
            and intro["instructions"].startswith("Introspection only.")
            and "tools" in intro["capabilities"], "inspection identity")
    request(None, "notifications/initialized", {})
    expected = json.loads((ROOT / "src-tauri/mcp/tools.json").read_text())
    listed = request(2, "tools/list", {})
    require(listed == {"tools": expected} and len(expected) == 10
            and {t["name"] for t in expected} == set(CALLS), "exact shipping catalog")
    for index, (name, args) in enumerate(CALLS.items(), 3):
        result = request(index, "tools/call", {"name": name, "arguments": args})
        require(result["isError"] is True and len(result["content"]) == 1
                and result["content"][0]["text"].startswith(
                    "E_MCP_INTROSPECTION_ONLY_REQUIRES_LOCAL_MACOS_APP:")
                and MARKER not in json.dumps(result), "denial for " + name)
    child.stdin.close()
    require(child.wait(timeout=10) == 0 and not child.stderr.read() and not child.stdout.read(),
            "clean shutdown")
    print("Passed initialize, 10 exact tool definitions and 10 denied calls with no fixture echo.")


if __name__ == "__main__":
    with subprocess.Popen(sys.argv[1:], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, encoding="utf-8") as server:
        try:
            check(server)
        finally:
            if server.poll() is None:
                server.kill()
