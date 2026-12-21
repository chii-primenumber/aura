"""Windows integration test. Close AuraFolders first. Uses an isolated APPDATA."""
import concurrent.futures
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

exe = Path(sys.argv[1] if len(sys.argv) > 1 else "AuraFolders.exe").resolve(strict=True)
user32 = ctypes.windll.user32
instance = "com.aurafolders.desktop-sic"
if user32.FindWindowW(instance, None):
    raise SystemExit("Please close the running instance before this test.")
root = Path(tempfile.mkdtemp(prefix="aura-test-"))
data = root / "AuraFolders"
data.mkdir()
state = data / "state.json"
state.write_text('{"folders":[],"settings":{}}', encoding="utf8")
env = dict(os.environ, APPDATA=str(root), WEBVIEW2_USER_DATA_FOLDER=str(root / "webview"))
print("Test data:", root, flush=True)


def run(*args, fail=False):
    p = subprocess.Popen([str(exe), *args], env=env, cwd=root,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        stdout, _ = p.communicate(timeout=50)
    except subprocess.TimeoutExpired:
        if p.poll() is None:
            p.kill()
        raise
    out = json.loads(stdout.decode("utf8"))
    assert p.returncode == int(fail) and out["ok"] != fail, (args[:2], out.get("error"), p.returncode)
    print(*args[:2], "rejected" if fail else "ok", flush=True)
    return out.get("result")


def close_test_app():
    hwnd = user32.FindWindowW(instance, None)
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if not pid.value:
        return
    # Only close the process started with this test profile.
    cmd = f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid.value}').CommandLine"
    line = subprocess.check_output(["powershell.exe", "-NoProfile", "-Command", cmd], creationflags=0x08000000)
    if b"--agent-request=" not in line or not (data / "agent").is_dir():
        return

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def find(h, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(h, ctypes.byref(owner))
        cls = ctypes.create_unicode_buffer(128)
        user32.GetClassNameW(h, cls, len(cls))
        if owner.value == pid.value and cls.value == "Tauri Window":
            user32.PostMessageW(h, 16, 0, 0)
        return True

    user32.EnumWindows(find, 0)
    for _ in range(60):
        if not user32.FindWindowW(instance, None):
            return
        time.sleep(0.1)
    raise RuntimeError("Test instance did not exit")


try:
    assert run("folder", "list") == []
    name = "中文 QA"
    folder = run("folder", "create", name, "--size", "2x3", "--at", "80", "96")["folder"]
    assert folder["title"] == name and folder["rows"] == 3 and folder["x"] == 80
    run("folder", "create", name, fail=True)
    run("folder", "create", "invalid", "--size", "0x9", fail=True)
    files = [root / ("测试 %s.txt" % n) for n in range(3)]
    for f in files:
        f.touch()
    run("folder", "add", name, str(files[0]), str(root / "missing"), fail=True)
    assert not run("folder", "list")[0]["items"]
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        assert all(v["added"] == 1 for v in pool.map(lambda f: run("folder", "add", name, str(f)), files))
    assert run("folder", "add", name, str(files[0]))["skipped"] == 1
    assert run("folder", "add", name, ".\\" + files[0].name)["skipped"] == 1
    run("folder", "reorder", name, files[1].name, "4", fail=True)
    assert run("folder", "reorder", name, files[2].name, "1")["folder"]["items"][0]["name"] == files[2].name
    run("folder", "move", name, "120", "200")
    run("folder", "resize", name, "1x1")
    run("layout", "export", "布局.json")
    run("layout", "export", "布局.json", fail=True)
    run("layout", "export", "布局.json", "--force")
    run("layout", "export", str(state), "--force", fail=True)
    run("folder", "rename", folder["id"], "renamed")
    run("folder", "remove", "renamed", files[2].name)
    assert files[2].exists()
    run("layout", "import", "布局.json", "--dry-run")
    assert run("folder", "list")[0]["title"] == "renamed"
    run("layout", "import", "布局.json")
    assert run("layout", "export") == json.loads((root / "布局.json").read_text(encoding="utf8"))
    bad = run("layout", "export")
    bad["folders"][0]["cols"] = 8
    (root / "bad.json").write_text(json.dumps(bad), encoding="utf8")
    run("layout", "import", "bad.json", fail=True)
    bad["folders"][0]["cols"] = 1
    bad["folders"].append(bad["folders"][0])
    (root / "duplicate.json").write_text(json.dumps(bad), encoding="utf8")
    run("layout", "import", "duplicate.json", fail=True)
    assert json.loads(state.read_text(encoding="utf8"))["folders"][0]["cols"] == 1
    entries = run("desktop", "list")
    unique = next((e for e in entries if sum(i["name"] == e["name"] for i in entries) == 1), None)
    if unique:
        assert run("folder", "add", name, unique["name"])["added"] == 1
    assert not list((data / "agent").iterdir())
    print("PASS")
finally:
    close_test_app()
    import shutil
    for subdir in [root / "webview", data / "icons"]:
        if subdir.exists():
            shutil.rmtree(subdir, ignore_errors=True)
