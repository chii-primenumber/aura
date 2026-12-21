"""End-to-end integration test for Aura local MCP Server (HTTP + Stdio + RBAC + latency).

Tests run against the live Aura.exe instance while preserving/restoring the user's
original mcp_config.json (default OFF) and deleting any test items created.
"""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

def resolve_aura_data_dir() -> Path:
    default_dir = Path(os.environ["APPDATA"]) / "Aura"
    bootstrap = default_dir / "storage.json"
    if bootstrap.is_file():
        try:
            cfg = json.loads(bootstrap.read_text(encoding="utf-8"))
            custom = (cfg.get("dataDir") or "").strip()
            if custom and Path(custom).is_dir():
                return Path(custom)
        except Exception:
            pass
    return default_dir


EXE = Path(r"E:\AuraFolders\Aura.exe")
DATA_DIR = resolve_aura_data_dir()
MCP_CONFIG = DATA_DIR / "mcp_config.json"
DEFAULT_PORT = 27183


def http_req(port: int, method: str, path: str, body=None, headers=None):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=data,
        headers=hdrs,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read()
            return resp.status, dict(resp.headers), json.loads(raw.decode("utf-8")) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            payload = json.loads(raw.decode("utf-8")) if raw else None
        except Exception:
            payload = raw.decode("utf-8", errors="replace")
        return e.code, dict(e.headers), payload


def dpapi_protect_hex(plain: str) -> str:
    """Encrypts a UTF-8 string using Windows CryptProtectData (same user scope)."""
    class DATA_BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_byte))]

    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    raw = plain.encode("utf-8")
    in_buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = DATA_BLOB(len(raw), ctypes.cast(in_buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = DATA_BLOB()
    ok = crypt32.CryptProtectData(
        ctypes.byref(in_blob), "AuraMcp", None, None, None, 0x01, ctypes.byref(out_blob)
    )
    if not ok:
        raise RuntimeError("CryptProtectData failed")
    try:
        out_bytes = ctypes.string_at(out_blob.pbData, out_blob.cbData)
        return out_bytes.hex()
    finally:
        kernel32.LocalFree(out_blob.pbData)


def rpc(port: int, token: str, method: str, params=None, req_id=1, session_id=None):
    hdrs = {"Authorization": f"Bearer {token}"}
    if session_id:
        hdrs["Mcp-Session-Id"] = session_id
    body = {"jsonrpc": "2.0", "method": method}
    if req_id is not None:
        body["id"] = req_id
    if params is not None:
        body["params"] = params
    return http_req(port, "POST", "/mcp", body=body, headers=hdrs)


def call_tool(port: int, token: str, name: str, arguments=None, req_id=10, session_id=None):
    status, _, data = rpc(
        port,
        token,
        "tools/call",
        {"name": name, "arguments": arguments or {}},
        req_id=req_id,
        session_id=session_id,
    )
    assert status == 200, (name, status, data)
    result = data["result"]
    is_err = result.get("isError", False)
    payload = result.get("structuredContent")
    if payload is None:
        payload = json.loads(result["content"][0]["text"])
    return is_err, payload


def run_isolated_test():
    """Runs an isolated Aura instance with custom AURA_DATA_DIR so user data is untouched."""
    # Note: single-instance mutex blocks a second Aura.exe while live Aura runs,
    # so this script is invoked with --live to test the running Aura.exe cleanly.
    raise SystemExit("Use --live mode while Aura.exe is running.")


def run_live_test(port: int):
    # Ensure mcp_config.json backup & restore
    had_cfg = MCP_CONFIG.exists()
    backup_bytes = MCP_CONFIG.read_bytes() if had_cfg else None

    token_rw = "aura_mcp_e2e_rw_" + os.urandom(16).hex()
    token_ro = "aura_mcp_e2e_ro_" + os.urandom(16).hex()
    perms_rw = {
        k: "write" for k in ["calendar", "todo", "memo", "mail", "layout", "widgets", "theme", "music", "system"]
    }
    perms_ro = {
        k: ("none" if k == "mail" else "read")
        for k in ["calendar", "todo", "memo", "mail", "layout", "widgets", "theme", "music", "system"]
    }
    test_cfg = {
        "version": 1,
        "enabled": True,
        "port": port,
        "confirmSensitive": True,
        "confirmTimeoutSecs": 60,
        "clients": [
            {
                "id": "e2e-rw",
                "name": "E2E RW",
                "clientType": "custom",
                "enabled": True,
                "tokenDpapiHex": dpapi_protect_hex(token_rw),
                "tokenPreview": "aura_mcp_e2e_…rw",
                "permissions": perms_rw,
                "requireConfirm": True,
                "createdAt": int(time.time()),
                "lastUsedAt": None,
                "callCount": 0,
            },
            {
                "id": "e2e-ro",
                "name": "E2E RO",
                "clientType": "custom",
                "enabled": True,
                "tokenDpapiHex": dpapi_protect_hex(token_ro),
                "tokenPreview": "aura_mcp_e2e_…ro",
                "permissions": perms_ro,
                "requireConfirm": True,
                "createdAt": int(time.time()),
                "lastUsedAt": None,
                "callCount": 0,
            },
        ],
    }

    created_task_id = None
    created_event_id = None
    try:
        # Write temporary test config & restart Aura to load it
        MCP_CONFIG.write_text(json.dumps(test_cfg, indent=2), encoding="utf-8")
        subprocess.run(["powershell", "-NoProfile", "-Command", "Stop-Process -Name Aura -Force -ErrorAction SilentlyContinue"], check=False)
        time.sleep(0.8)
        subprocess.run(["powershell", "-NoProfile", "-Command", f"Start-Process explorer.exe -ArgumentList '{EXE}'"], check=True)

        # Wait for health endpoint
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                st, _, data = http_req(port, "GET", "/health")
                if st == 200 and data.get("ok"):
                    print("[OK] Health check:", data)
                    break
            except Exception:
                pass
            time.sleep(0.3)
        else:
            raise RuntimeError(f"MCP server did not come up on 127.0.0.1:{port}")

        # 1. Security checks
        st, _, _ = http_req(port, "GET", "/mcp")
        assert st == 405, f"Expected 405 on GET /mcp, got {st}"
        st, _, _ = http_req(port, "POST", "/mcp", body={}, headers={"Origin": "https://evil.example"})
        assert st == 403, f"Expected 403 on evil Origin, got {st}"
        st, _, _ = http_req(port, "POST", "/mcp", body={})
        assert st == 401, f"Expected 401 without token, got {st}"
        st, _, _ = http_req(port, "POST", "/mcp", body={}, headers={"Authorization": "Bearer wrong"})
        assert st == 401, f"Expected 401 with bad token, got {st}"
        print("[OK] Security gates (405 / 403 Origin / 401 Auth)")

        # 2. Initialize & session
        st, hdrs, init = rpc(
            port,
            token_rw,
            "initialize",
            {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "e2e", "version": "1.0"}},
            req_id=1,
        )
        assert st == 200 and init["result"]["protocolVersion"] == "2025-03-26"
        sid = hdrs.get("Mcp-Session-Id") or hdrs.get("mcp-session-id")
        assert sid, "Missing Mcp-Session-Id"
        st, _, _ = rpc(port, token_rw, "notifications/initialized", req_id=None, session_id=sid)
        assert st == 202, f"Expected 202 on notification, got {st}"
        st, _, ping = rpc(port, token_rw, "ping", req_id=2, session_id=sid)
        assert st == 200 and ping["result"] == {}
        print("[OK] Initialize / notification (202) / ping")

        # 3. RBAC tool filtering
        _, _, list_rw = rpc(port, token_rw, "tools/list", req_id=3, session_id=sid)
        _, _, list_ro = rpc(port, token_ro, "tools/list", req_id=3)
        rw_names = {t["name"] for t in list_rw["result"]["tools"]}
        ro_names = {t["name"] for t in list_ro["result"]["tools"]}
        assert "aura_mail_send" in rw_names and len(rw_names) >= 27, f"rw_names={len(rw_names)}"
        assert "aura_mail_list_accounts" not in ro_names
        assert "aura_todo_create" not in ro_names
        assert "aura_system_status" in ro_names
        is_err, deny_payload = call_tool(port, token_ro, "aura_todo_create", {"title": "denied"})
        assert is_err and "权限" in deny_payload.get("error", "")
        print(f"[OK] RBAC filtering (RW={len(rw_names)} tools, RO={len(ro_names)} tools, denied write verified)")

        # 4. Resources list & read
        _, _, res_list = rpc(port, token_rw, "resources/list", req_id=4, session_id=sid)
        uris = {r["uri"] for r in res_list["result"]["resources"]}
        assert {"aura://planner/today", "aura://memos", "aura://layout", "aura://theme", "aura://status"} <= uris
        _, _, res_theme = rpc(port, token_rw, "resources/read", {"uri": "aura://theme"}, req_id=5, session_id=sid)
        assert "settings" in json.loads(res_theme["result"]["contents"][0]["text"])
        print(f"[OK] Resources ({len(uris)} URIs)")

        # 5. Live tool calls across domains (non-destructive / reversible)
        for name, args in [
            ("aura_system_status", {"includeMetrics": True, "includeControls": True}),
            ("aura_music_status", {}),
            ("aura_layout_get", {}),
            ("aura_widgets_catalog", {}),
            ("aura_widgets_list", {}),
            ("aura_theme_get", {}),
            ("aura_memo_list", {}),
            ("aura_mail_list_accounts", {}),
            ("aura_calendar_list", {}),
            ("aura_todo_list", {}),
        ]:
            is_err, payload = call_tool(port, token_rw, name, args, session_id=sid)
            assert not is_err, (name, payload)
        print("[OK] Read calls across all 9 domains succeeded")

        # 6. Write + cleanup verification (planner task & event)
        is_err, ev_res = call_tool(
            port, token_rw, "aura_calendar_create_event",
            {"title": "[MCP-E2E-TEMP]", "startDate": "2026-12-20", "startTime": "23:55", "allDay": False},
            session_id=sid,
        )
        assert not is_err, ev_res
        created_event_id = ev_res["event"]["id"]
        is_err, task_res = call_tool(
            port, token_rw, "aura_todo_create",
            {"title": "[MCP-E2E-TEMP]", "priority": "low"},
            session_id=sid,
        )
        assert not is_err, task_res
        created_task_id = task_res["task"]["id"]
        is_err, upd_res = call_tool(
            port, token_rw, "aura_todo_update",
            {"id": created_task_id, "done": True},
            session_id=sid,
        )
        assert not is_err and upd_res["task"]["done"] is True
        print("[OK] Planner write/update roundtrip verified")

        # 7. HTTP Latency benchmark (20 pings + 10 layout reads)
        ping_lat = []
        for i in range(20):
            t0 = time.perf_counter()
            st, _, _ = rpc(port, token_rw, "ping", req_id=100 + i, session_id=sid)
            assert st == 200
            ping_lat.append((time.perf_counter() - t0) * 1000)
        layout_lat = []
        for i in range(10):
            t0 = time.perf_counter()
            is_err, _ = call_tool(port, token_rw, "aura_layout_get", req_id=200 + i, session_id=sid)
            assert not is_err
            layout_lat.append((time.perf_counter() - t0) * 1000)
        print(
            f"[PERF] HTTP ping p50={statistics.median(ping_lat):.2f}ms max={max(ping_lat):.2f}ms | "
            f"layout_get p50={statistics.median(layout_lat):.2f}ms max={max(layout_lat):.2f}ms"
        )

        # 8. DELETE session
        st, _, _ = http_req(port, "DELETE", "/mcp", headers={"Authorization": f"Bearer {token_rw}", "Mcp-Session-Id": sid})
        assert st == 200
        print("[OK] DELETE /mcp session teardown")

        # 9. Stdio transport E2E via real Aura.exe mcp-stdio
        env = dict(os.environ, AURA_MCP_TOKEN=token_ro, AURA_MCP_PORT=str(port))
        proc = subprocess.Popen(
            [str(EXE), "mcp-stdio", "--port", str(port)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            text=True,
            encoding="utf-8",
            creationflags=0x08000000,
        )
        t0 = time.perf_counter()
        messages = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "stdio-e2e", "version": "1.0"}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "aura_theme_get", "arguments": {}}},
        ]
        stdin_payload = "\n".join(json.dumps(m) for m in messages) + "\n"
        out, err = proc.communicate(stdin_payload, timeout=15)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        assert proc.returncode == 0, f"stdio rc={proc.returncode} err={err}"
        lines = [json.loads(line) for line in out.strip().splitlines() if line.strip()]
        assert len(lines) == 3, f"Expected 3 JSON-RPC responses, got {len(lines)}: {out!r}"
        assert lines[0]["result"]["serverInfo"]["name"] == "aura-mcp"
        assert len(lines[1]["result"]["tools"]) == len(ro_names)
        assert not lines[2]["result"].get("isError", False)
        print(f"[OK] Stdio bridge E2E (3 responses, 0 noise lines, total={elapsed_ms:.1f}ms, stderr={err!r})")

        # 10. Clean up temporary planner items directly from planner.json (no confirm modal needed)
        planner_path = DATA_DIR / "planner.json"
        if planner_path.exists():
            pdata = json.loads(planner_path.read_text(encoding="utf-8"))
            if created_event_id:
                pdata["events"] = [e for e in pdata.get("events", []) if e.get("id") != created_event_id]
            if created_task_id:
                pdata["tasks"] = [t for t in pdata.get("tasks", []) if t.get("id") != created_task_id]
            planner_path.write_text(json.dumps(pdata, ensure_ascii=False, indent=2), encoding="utf-8")
            print("[OK] Cleaned up temporary planner E2E entries")

        print("ALL E2E PASSED")
    finally:
        # Always restore original mcp_config.json & restart Aura cleanly
        if had_cfg and backup_bytes is not None:
            MCP_CONFIG.write_bytes(backup_bytes)
        else:
            MCP_CONFIG.unlink(missing_ok=True)
            (DATA_DIR / "mcp_config.bak").unlink(missing_ok=True)
        subprocess.run(["powershell", "-NoProfile", "-Command", "Stop-Process -Name Aura -Force -ErrorAction SilentlyContinue"], check=False)
        time.sleep(0.8)
        subprocess.run(["powershell", "-NoProfile", "-Command", f"Start-Process explorer.exe -ArgumentList '{EXE}'"], check=False)
        time.sleep(1.5)


if __name__ == "__main__":
    if "--live" in sys.argv:
        run_live_test(DEFAULT_PORT)
    else:
        run_isolated_test()
