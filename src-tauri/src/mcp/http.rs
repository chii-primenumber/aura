use super::config::{
    self, McpAuditEntry, McpClientStored, McpConfirmRequest, MAX_AUDIT_ENTRIES,
};
use super::registry::{client_allows, AccessLevel, ToolContext, ToolRegistry};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 32 * 1024;
const MAX_CONCURRENT_CONNS: usize = 32;
const SUPPORTED_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";

pub struct PendingConfirmation {
    pub info: McpConfirmRequest,
    pub tx: mpsc::SyncSender<bool>,
}

pub struct McpRuntimeState {
    pub data_dir: PathBuf,
    pub config: config::McpConfigFile,
    pub app: Option<AppHandle>,
    pub rt: Option<Arc<crate::SharedRuntime>>,
    pub registry: Arc<ToolRegistry>,
    pub sessions: HashMap<String, String>,
    pub pending: HashMap<String, PendingConfirmation>,
    pub audit_logs: VecDeque<McpAuditEntry>,
    pub last_error: Option<String>,
}

impl McpRuntimeState {
    pub fn record_audit(
        &mut self,
        client_id: &str,
        client_name: &str,
        tool: &str,
        ok: bool,
        duration_ms: u64,
        error: Option<String>,
    ) {
        self.audit_logs.push_front(McpAuditEntry {
            ts: config::now_unix_secs(),
            client_id: client_id.to_string(),
            client_name: client_name.to_string(),
            tool: tool.to_string(),
            ok,
            duration_ms,
            error,
        });
        while self.audit_logs.len() > MAX_AUDIT_ENTRIES {
            self.audit_logs.pop_back();
        }
    }
}

pub struct RunningServer {
    pub port: u16,
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl RunningServer {
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Unblock accept() immediately with a loopback self-connect.
        let _ = TcpStream::connect_timeout(
            &format!("127.0.0.1:{}", self.port).parse().unwrap(),
            Duration::from_millis(120),
        );
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

pub fn start_server(
    port: u16,
    state: Arc<Mutex<McpRuntimeState>>,
) -> Result<RunningServer, String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|e| format!("无法绑定 127.0.0.1:{port}：{e}"))?;
    let actual_port = listener
        .local_addr()
        .map(|a| a.port())
        .unwrap_or(port);
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = Arc::clone(&stop);
    let active_conns = Arc::new(AtomicUsize::new(0));

    let handle = std::thread::Builder::new()
        .name("aura-mcp-http".into())
        .spawn(move || {
            for incoming in listener.incoming() {
                if stop_flag.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = incoming else {
                    continue;
                };
                if stop_flag.load(Ordering::SeqCst) {
                    break;
                }
                // Extra guard: only ever accept loopback peers.
                if !stream.peer_addr().is_ok_and(|a| a.ip().is_loopback()) {
                    continue;
                }
                if active_conns.load(Ordering::SeqCst) >= MAX_CONCURRENT_CONNS {
                    let mut s = stream;
                    write_http_json(&mut s, 503, "Service Unavailable", None, &json!({ "error": "连接数已达上限" }));
                    continue;
                }
                active_conns.fetch_add(1, Ordering::SeqCst);
                let conns = Arc::clone(&active_conns);
                let st = Arc::clone(&state);
                std::thread::spawn(move || {
                    handle_connection(stream, st, actual_port);
                    conns.fetch_sub(1, Ordering::SeqCst);
                });
            }
        })
        .map_err(|e| format!("启动 MCP 服务线程失败：{e}"))?;

    Ok(RunningServer {
        port: actual_port,
        stop,
        handle: Some(handle),
    })
}

pub fn is_loopback_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    let without_port = if let Some(rest) = h.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        h.split(':').next().unwrap_or("")
    };
    matches!(without_port, "127.0.0.1" | "localhost" | "::1")
}

pub fn is_allowed_origin(origin: &str) -> bool {
    let o = origin.trim().to_ascii_lowercase();
    if o.is_empty() {
        return true;
    }
    let Some(rest) = o.strip_prefix("http://").or_else(|| o.strip_prefix("https://")) else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    is_loopback_host(authority)
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn read_chunked_body<R: BufRead>(reader: &mut R) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let mut size_line = String::new();
        let n = reader.read_line(&mut size_line).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        let hex = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex, 16).map_err(|_| "无效的 chunk 长度".to_string())?;
        if chunk_len == 0 {
            // Read trailing CRLF/headers
            let mut trailer = String::new();
            loop {
                trailer.clear();
                if reader.read_line(&mut trailer).unwrap_or(0) == 0 || trailer == "\r\n" || trailer == "\n" {
                    break;
                }
            }
            break;
        }
        if out.len() + chunk_len > MAX_BODY_BYTES {
            return Err("请求体超过限制".into());
        }
        let mut buf = vec![0u8; chunk_len];
        reader.read_exact(&mut buf).map_err(|e| e.to_string())?;
        out.extend_from_slice(&buf);
        let mut crlf = [0u8; 2];
        let _ = reader.read_exact(&mut crlf);
    }
    Ok(out)
}

fn parse_http_request(stream: &TcpStream) -> Result<HttpRequest, (u16, &'static str, String)> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| (500, "Internal Server Error", e.to_string()))?);
    let mut req_line = String::new();
    let n = reader.read_line(&mut req_line).map_err(|e| (400, "Bad Request", e.to_string()))?;
    if n == 0 {
        return Err((400, "Bad Request", "空请求".into()));
    }
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let raw_target = parts.next().unwrap_or("");
    let path = raw_target.split('?').next().unwrap_or("").to_string();

    let mut headers = HashMap::new();
    let mut total_header_bytes = req_line.len();
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line).map_err(|e| (400, "Bad Request", e.to_string()))?;
        if read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        total_header_bytes += read;
        if total_header_bytes > MAX_HEADER_BYTES {
            return Err((431, "Request Header Fields Too Large", "请求头过大".into()));
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let body = if headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
    {
        read_chunked_body(&mut reader).map_err(|e| (400, "Bad Request", e))?
    } else if let Some(cl) = headers.get("content-length") {
        let len: usize = cl.parse().map_err(|_| (400, "Bad Request", "无效 Content-Length".into()))?;
        if len > MAX_BODY_BYTES {
            return Err((413, "Payload Too Large", "请求体过大".into()));
        }
        let mut buf = vec![0u8; len];
        reader.read_exact(&mut buf).map_err(|e| (400, "Bad Request", e.to_string()))?;
        buf
    } else {
        Vec::new()
    };

    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) {
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(ct) = content_type {
        head.push_str(&format!("Content-Type: {ct}\r\n"));
    }
    for (k, v) in extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

fn write_http_json(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    session_id: Option<&str>,
    value: &Value,
) {
    let bytes = serde_json::to_vec(value).unwrap_or_default();
    if let Some(sid) = session_id {
        write_http_response(
            stream,
            status,
            reason,
            Some("application/json; charset=utf-8"),
            &[("Mcp-Session-Id", sid)],
            &bytes,
        );
    } else {
        write_http_response(
            stream,
            status,
            reason,
            Some("application/json; charset=utf-8"),
            &[],
            &bytes,
        );
    }
}

fn extract_bearer(headers: &HashMap<String, String>) -> Option<&str> {
    let auth = headers.get("authorization")?;
    let (scheme, token) = auth.split_once(' ')?;
    if scheme.eq_ignore_ascii_case("bearer") {
        let t = token.trim();
        (!t.is_empty()).then_some(t)
    } else {
        None
    }
}

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn jsonrpc_err(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message.into() }
    })
}

fn tool_text_result(value: &Value, is_error: bool) -> Value {
    let text = serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string());
    let mut obj = json!({
        "content": [{ "type": "text", "text": text }],
        "isError": is_error,
    });
    if !is_error && (value.is_object() || value.is_array()) {
        obj["structuredContent"] = value.clone();
    }
    obj
}

fn handle_connection(mut stream: TcpStream, state: Arc<Mutex<McpRuntimeState>>, _port: u16) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let req = match parse_http_request(&stream) {
        Ok(r) => r,
        Err((code, reason, msg)) => {
            write_http_json(&mut stream, code, reason, None, &json!({ "error": msg }));
            return;
        }
    };

    // Strict loopback Host & Origin validation (DNS-rebinding defense).
    if let Some(host) = req.headers.get("host") {
        if !is_loopback_host(host) {
            write_http_json(&mut stream, 403, "Forbidden", None, &json!({ "error": "仅允许本机 Host 访问" }));
            return;
        }
    }
    if let Some(origin) = req.headers.get("origin") {
        if !is_allowed_origin(origin) {
            write_http_json(&mut stream, 403, "Forbidden", None, &json!({ "error": "拒绝非本机 Origin 请求" }));
            return;
        }
    }

    if req.path == "/health" && req.method == "GET" {
        write_http_json(
            &mut stream,
            200,
            "OK",
            None,
            &json!({ "ok": true, "service": "aura-mcp", "version": env!("CARGO_PKG_VERSION") }),
        );
        return;
    }

    if req.path != "/mcp" {
        write_http_json(&mut stream, 404, "Not Found", None, &json!({ "error": "未找到端点，请使用 /mcp" }));
        return;
    }

    match req.method.as_str() {
        "GET" => {
            write_http_response(
                &mut stream,
                405,
                "Method Not Allowed",
                Some("application/json; charset=utf-8"),
                &[("Allow", "POST, DELETE")],
                br#"{"error":"Streamable HTTP GET SSE is not enabled on this lightweight server; use POST /mcp."}"#,
            );
            return;
        }
        "DELETE" => {
            if let Some(sid) = req.headers.get("mcp-session-id") {
                if let Ok(mut st) = state.lock() {
                    st.sessions.remove(sid);
                }
            }
            write_http_response(&mut stream, 200, "OK", None, &[], b"");
            return;
        }
        "POST" => {}
        _ => {
            write_http_response(
                &mut stream,
                405,
                "Method Not Allowed",
                None,
                &[("Allow", "POST, DELETE")],
                b"",
            );
            return;
        }
    }

    // Authenticate Bearer token against DPAPI-protected per-client keys.
    let Some(bearer) = extract_bearer(&req.headers) else {
        write_http_response(
            &mut stream,
            401,
            "Unauthorized",
            Some("application/json; charset=utf-8"),
            &[("WWW-Authenticate", "Bearer realm=\"aura-mcp\"")],
            r#"{"error":"缺少 Authorization: Bearer <token>"}"#.as_bytes(),
        );
        return;
    };

    let (client, registry, data_dir, app, rt, confirm_global, timeout_secs) = {
        let Ok(st) = state.lock() else {
            write_http_json(&mut stream, 500, "Internal Server Error", None, &json!({ "error": "状态锁定失败" }));
            return;
        };
        if !st.config.enabled {
            write_http_json(&mut stream, 503, "Service Unavailable", None, &json!({ "error": "MCP 服务已禁用" }));
            return;
        }
        let Some(matched) = config::verify_bearer_token(&st.config, bearer) else {
            write_http_response(
                &mut stream,
                401,
                "Unauthorized",
                Some("application/json; charset=utf-8"),
                &[("WWW-Authenticate", "Bearer realm=\"aura-mcp\"")],
                r#"{"error":"令牌无效或客户端已停用"}"#.as_bytes(),
            );
            return;
        };
        (
            matched,
            Arc::clone(&st.registry),
            st.data_dir.clone(),
            st.app.clone(),
            st.rt.clone(),
            st.config.confirm_sensitive,
            st.config.confirm_timeout_secs,
        )
    };

    let incoming_sid = req.headers.get("mcp-session-id").cloned();
    let payload: Value = match serde_json::from_slice(&req.body) {
        Ok(v) => v,
        Err(e) => {
            write_http_json(
                &mut stream,
                200,
                "OK",
                incoming_sid.as_deref(),
                &jsonrpc_err(Value::Null, -32700, format!("JSON 解析失败：{e}")),
            );
            return;
        }
    };

    let mut session_id = incoming_sid;
    let ctx = ToolContext {
        app,
        rt,
        data_dir,
        client_id: client.id.clone(),
        client_name: client.name.clone(),
    };

    if let Some(batch) = payload.as_array() {
        let mut responses = Vec::new();
        for item in batch {
            if let Some(resp) = dispatch_rpc(
                item,
                &client,
                &registry,
                &ctx,
                &state,
                &mut session_id,
                confirm_global,
                timeout_secs,
            ) {
                responses.push(resp);
            }
        }
        if responses.is_empty() {
            write_http_response(&mut stream, 202, "Accepted", None, &[], b"");
        } else {
            write_http_json(
                &mut stream,
                200,
                "OK",
                session_id.as_deref(),
                &Value::Array(responses),
            );
        }
        return;
    }

    match dispatch_rpc(
        &payload,
        &client,
        &registry,
        &ctx,
        &state,
        &mut session_id,
        confirm_global,
        timeout_secs,
    ) {
        Some(resp) => write_http_json(&mut stream, 200, "OK", session_id.as_deref(), &resp),
        None => {
            if let Some(sid) = session_id.as_deref() {
                write_http_response(&mut stream, 202, "Accepted", None, &[("Mcp-Session-Id", sid)], b"");
            } else {
                write_http_response(&mut stream, 202, "Accepted", None, &[], b"");
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn dispatch_rpc(
    msg: &Value,
    client: &McpClientStored,
    registry: &ToolRegistry,
    ctx: &ToolContext,
    state: &Arc<Mutex<McpRuntimeState>>,
    session_id: &mut Option<String>,
    confirm_global: bool,
    timeout_secs: u64,
) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    // Notifications (no id) never return a response body.
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let id = id.unwrap();

    let resp = match method {
        "initialize" => {
            let requested = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(DEFAULT_PROTOCOL_VERSION);
            let negotiated = if SUPPORTED_VERSIONS.contains(&requested) {
                requested
            } else {
                DEFAULT_PROTOCOL_VERSION
            };
            let sid = Uuid::new_v4().to_string();
            if let Ok(mut st) = state.lock() {
                st.sessions.insert(sid.clone(), client.id.clone());
            }
            *session_id = Some(sid);
            jsonrpc_ok(
                id,
                json!({
                    "protocolVersion": negotiated,
                    "capabilities": {
                        "tools": { "listChanged": false },
                        "resources": { "listChanged": false }
                    },
                    "serverInfo": {
                        "name": "aura-mcp",
                        "title": "Aura Desktop MCP",
                        "version": env!("CARGO_PKG_VERSION")
                    },
                    "instructions": "Aura 本地桌面助手 MCP 服务。已按客户端授权范围动态过滤可用工具；敏感操作会弹出 Aura 桌面确认框等待用户批准。"
                }),
            )
        }
        "ping" => jsonrpc_ok(id, json!({})),
        "tools/list" => {
            let tools = registry.list_tools_for(client);
            jsonrpc_ok(id, json!({ "tools": tools }))
        }
        "resources/list" => {
            let resources = registry.list_resources_for(client);
            jsonrpc_ok(id, json!({ "resources": resources }))
        }
        "resources/read" => {
            let uri = params.get("uri").and_then(Value::as_str).unwrap_or("");
            let Some(res) = registry.find_resource(uri) else {
                return Some(jsonrpc_err(id, -32002, format!("未找到资源：{uri}")));
            };
            if !client_allows(client, res.scope, AccessLevel::Read) {
                return Some(jsonrpc_err(id, -32003, format!("无权访问资源领域：{}", res.scope)));
            }
            match (res.handler)(ctx) {
                Ok(val) => {
                    let text = serde_json::to_string_pretty(&val).unwrap_or_default();
                    jsonrpc_ok(
                        id,
                        json!({
                            "contents": [{
                                "uri": res.uri,
                                "mimeType": res.mime_type,
                                "text": text,
                            }]
                        }),
                    )
                }
                Err(e) => jsonrpc_err(id, -32000, e),
            }
        }
        "tools/call" => {
            let started = Instant::now();
            let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let Some(tool) = registry.find_tool(tool_name) else {
                return Some(jsonrpc_err(id, -32601, format!("未知工具：{tool_name}")));
            };
            if !client_allows(client, tool.scope, tool.access) {
                let err_msg = format!(
                    "客户端「{}」没有 {} 模块的{}权限",
                    client.name,
                    tool.scope,
                    if matches!(tool.access, AccessLevel::Write) { "写入" } else { "读取" }
                );
                if let Ok(mut st) = state.lock() {
                    st.record_audit(&client.id, &client.name, tool_name, false, 0, Some(err_msg.clone()));
                }
                return Some(jsonrpc_ok(id, tool_text_result(&json!({ "error": err_msg }), true)));
            }

            // Interactive confirmation for sensitive operations.
            if confirm_global && client.require_confirm {
                if let Some(action_label) = tool.sensitive_label(&args) {
                    let summary = (tool.summary)(&args);
                    let approved = request_user_confirmation(
                        state,
                        &client.id,
                        &client.name,
                        tool.name,
                        tool.title,
                        &action_label,
                        &summary,
                        tool.scope,
                        timeout_secs,
                    );
                    if let Err(reason) = approved {
                        let elapsed = started.elapsed().as_millis() as u64;
                        if let Ok(mut st) = state.lock() {
                            st.record_audit(&client.id, &client.name, tool_name, false, elapsed, Some(reason.clone()));
                        }
                        return Some(jsonrpc_ok(
                            id,
                            tool_text_result(&json!({ "error": reason, "denied": true }), true),
                        ));
                    }
                }
            }

            let call_res = (tool.handler)(ctx, args);
            let elapsed = started.elapsed().as_millis() as u64;

            if let Ok(mut st) = state.lock() {
                if let Some(c) = st.config.clients.iter_mut().find(|c| c.id == client.id) {
                    c.call_count = c.call_count.saturating_add(1);
                    c.last_used_at = Some(config::now_unix_secs());
                }
                match &call_res {
                    Ok(_) => st.record_audit(&client.id, &client.name, tool_name, true, elapsed, None),
                    Err(e) => st.record_audit(&client.id, &client.name, tool_name, false, elapsed, Some(e.clone())),
                }
            }

            match call_res {
                Ok(val) => jsonrpc_ok(id, tool_text_result(&val, false)),
                Err(e) => jsonrpc_ok(id, tool_text_result(&json!({ "error": e }), true)),
            }
        }
        _ => jsonrpc_err(id, -32601, format!("不支持的方法：{method}")),
    };
    Some(resp)
}

#[allow(clippy::too_many_arguments)]
fn request_user_confirmation(
    state: &Arc<Mutex<McpRuntimeState>>,
    client_id: &str,
    client_name: &str,
    tool_name: &str,
    tool_title: &str,
    action_label: &str,
    summary: &str,
    scope: &str,
    timeout_secs: u64,
) -> Result<(), String> {
    let id = Uuid::new_v4().to_string();
    let now = config::now_unix_secs();
    let timeout = timeout_secs.clamp(10, 300);
    let info = McpConfirmRequest {
        id: id.clone(),
        client_id: client_id.to_string(),
        client_name: client_name.to_string(),
        tool_name: tool_name.to_string(),
        tool_title: tool_title.to_string(),
        action_label: action_label.to_string(),
        summary: summary.to_string(),
        scope: scope.to_string(),
        created_at: now,
        expires_at: now + timeout as i64,
    };
    let (tx, rx) = mpsc::sync_channel::<bool>(1);
    let app_opt = {
        let mut st = state.lock().map_err(|_| "状态锁失败")?;
        st.pending.insert(id.clone(), PendingConfirmation { info: info.clone(), tx });
        st.app.clone()
    };

    if let Some(app) = &app_opt {
        let _ = app.emit("aura://mcp-confirm-request", &info);
    } else {
        // Without a GUI window to confirm, fail closed for safety.
        if let Ok(mut st) = state.lock() {
            st.pending.remove(&id);
        }
        return Err("敏感操作需要 Aura 界面确认".into());
    }

    let decision = rx.recv_timeout(Duration::from_secs(timeout));
    if let Ok(mut st) = state.lock() {
        st.pending.remove(&id);
    }
    if let Some(app) = &app_opt {
        let _ = app.emit("aura://mcp-confirm-resolved", json!({ "id": id }));
    }

    match decision {
        Ok(true) => Ok(()),
        Ok(false) => Err("用户已拒绝此敏感操作".into()),
        Err(_) => Err("等待用户确认超时，操作已取消".into()),
    }
}

#[allow(dead_code)]
fn _keep_hashset(_: HashSet<String>) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::registry::build_default_registry;

    fn test_state(token: &str, perms: &[(&str, config::ScopePermission)]) -> Arc<Mutex<McpRuntimeState>> {
        let mut cfg = config::McpConfigFile::default();
        cfg.enabled = true;
        let mut permissions = config::default_permissions();
        for (_, v) in permissions.iter_mut() {
            *v = config::ScopePermission::None;
        }
        for (k, v) in perms {
            permissions.insert((*k).into(), *v);
        }
        cfg.clients.push(McpClientStored {
            id: "c-test".into(),
            name: "QA".into(),
            client_type: "custom".into(),
            enabled: true,
            token_dpapi_hex: config::protect_token(token).unwrap(),
            token_preview: config::make_token_preview(token),
            permissions,
            require_confirm: true,
            created_at: 0,
            last_used_at: None,
            call_count: 0,
        });
        Arc::new(Mutex::new(McpRuntimeState {
            data_dir: std::env::temp_dir(),
            config: cfg,
            app: None,
            rt: None,
            registry: Arc::new(build_default_registry()),
            sessions: HashMap::new(),
            pending: HashMap::new(),
            audit_logs: VecDeque::new(),
            last_error: None,
        }))
    }

    fn raw_http(port: u16, req: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        s.write_all(req.as_bytes()).unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        resp
    }

    #[test]
    fn host_and_origin_validation_blocks_remote() {
        assert!(is_loopback_host("127.0.0.1:27183"));
        assert!(is_loopback_host("localhost:27183"));
        assert!(is_loopback_host("[::1]:27183"));
        assert!(!is_loopback_host("evil.com:27183"));
        assert!(!is_loopback_host("192.168.1.5:27183"));
        assert!(is_allowed_origin(""));
        assert!(is_allowed_origin("http://127.0.0.1:5189"));
        assert!(is_allowed_origin("http://localhost:3000"));
        assert!(!is_allowed_origin("https://evil.example.com"));
    }

    #[cfg(windows)]
    #[test]
    fn http_server_auth_rbac_and_lifecycle() {
        let token = config::generate_token();
        let st = test_state(
            &token,
            &[
                ("system", config::ScopePermission::Read),
                ("calendar", config::ScopePermission::Write),
            ],
        );
        let mut srv = start_server(0, st).unwrap();
        let port = srv.port;

        // Health check
        let health = raw_http(port, &format!("GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"));
        assert!(health.starts_with("HTTP/1.1 200 OK"));
        assert!(health.contains("aura-mcp"));

        // GET /mcp -> 405
        let get_mcp = raw_http(port, &format!("GET /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"));
        assert!(get_mcp.starts_with("HTTP/1.1 405"));

        // Non-loopback Origin -> 403
        let bad_origin = raw_http(
            port,
            &format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.com\r\nContent-Length: 2\r\n\r\n{{}}"),
        );
        assert!(bad_origin.starts_with("HTTP/1.1 403"));

        // Missing token -> 401
        let no_auth = raw_http(
            port,
            &format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 2\r\n\r\n{{}}"),
        );
        assert!(no_auth.starts_with("HTTP/1.1 401"));

        // initialize
        let init_body = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"#;
        let init_resp = raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{init_body}",
                init_body.len()
            ),
        );
        assert!(init_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(init_resp.contains("Mcp-Session-Id:"));
        assert!(init_resp.contains("\"2025-03-26\""));

        // tools/list filters strictly to granted scopes
        let list_body = r#"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}"#;
        let list_resp = raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{list_body}",
                list_body.len()
            ),
        );
        let (_, json_part) = list_resp.split_once("\r\n\r\n").unwrap();
        let parsed: Value = serde_json::from_str(json_part).unwrap();
        let names: Vec<&str> = parsed["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert!(names.contains(&"aura_system_status"));
        assert!(names.contains(&"aura_calendar_create_event"));
        assert!(!names.contains(&"aura_system_control")); // read only
        assert!(!names.contains(&"aura_mail_list_accounts")); // none

        // Direct call to unauthorized tool is denied
        let call_body = r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"aura_mail_list_accounts","arguments":{}}}"#;
        let call_resp = raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{call_body}",
                call_body.len()
            ),
        );
        assert!(call_resp.contains("\"isError\":true"));

        // Notification -> 202 Accepted
        let notif_body = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        let notif_resp = raw_http(
            port,
            &format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{notif_body}",
                notif_body.len()
            ),
        );
        assert!(notif_resp.starts_with("HTTP/1.1 202"));

        srv.stop();
    }
}
