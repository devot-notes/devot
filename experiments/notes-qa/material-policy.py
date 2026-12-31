"""Exercise the otherwise dormant macOS 26 branch in a disposable headless
copy. This checks session policy, geometry and input. It cannot render Glass.
"""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(sys.argv[1])
app = (root / "App.tsx").read_text()
policy = "supportsGlass(platform.os, platform.version, reduceMotion())"
assert app.count(policy) == 1
assert app.count("glassEffect:") == 1
assert all("backdropFilter" not in p.read_text() for p in root.glob("*.tsx"))
assert "glassEffect" not in (root / "Reading.tsx").read_text()
assert "glassEffect" not in (root / "Library.tsx").read_text()
assert "glassEffect: glass() ? 'regular' : 'none'" in app
with tempfile.TemporaryDirectory(prefix="notes-material-policy-") as tmp:
    dest = Path(tmp)
    for file in root.iterdir():
        if file.is_file() and file.suffix in (".ts", ".tsx", ".png", ".js", ".json"):
            shutil.copy(file, dest)
    # No alternate renderer, switch or platform override in the packaged kit.
    (dest / "App.tsx").write_text(app.replace(policy, "supportsGlass(platform.os, '26.0', reduceMotion())"))
    print("SIMULATED platform version 26.0 · headless only · no native pixels", flush=True)
    result = subprocess.run(["nsh", "test", "Material.test.tsx"], cwd=dest, capture_output=True, text=True)
    log = result.stdout + result.stderr
    print(log)
    result.check_returncode()
    assert log.count("HOST_CHOICE Glass off") == 2
