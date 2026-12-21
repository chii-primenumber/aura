use super::config::{self, DEFAULT_MCP_PORT};
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

fn parse_arg_value(args: &[String], flag: &str) -> Option<String> {
    let mut i = 0;
    while i < args.len() {
        if args[i] == flag {
            return args.get(i + 1).cloned();
        }
        if let Some(rest) = args[i].strip_prefix(&format!("{flag}=")) {
            return Some(rest.to_string());
        }
        i += 1;
    }
    None
}

fn parse_port_from_url(url: &str) -> Option<u16> {
    let rest = url.strip_prefix("http://")?;
    let host_port = rest.split('/').next()?;
    let (host, port_str) = host_port.rsplit_once(':')?;
    if !matches!(host, "127.0.0.1" | "localhost") {
        return None;
    }
    port_str.parse::<u16>().ok()
}

fn forward_post(
    port: u16,
    token: &str,
    session_id: Option<&str>,
    body: &str,
) -> Result<(u16, Option<String>, Vec<u8>), String> {
    let addr = format!("127.0.0.1:{port}")
        .parse()
        .map_err(|_| "无效本机地址".to_string())?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))
        .map_err(|e| format!("无法连接 Aura 本地 MCP 服务 (127.0.0.1:{port})，请确认 Aura 已运行且在设置中启用了 MCP：{e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(310)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut req = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(sid) = session_id {
        req.push_str(&format!("Mcp-Session-Id: {sid}\r\n"));
    }
    req.push_str("\r\n");
    req.push_str(body);

    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader.read_line(&mut status_line).map_err(|e| e.to_string())?;
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(500);

    let mut next_sid = None;
    let mut content_len: Option<usize> = None;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).map_err(|e| e.to_string())?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let vv = v.trim();
            if kl == "mcp-session-id" {
                next_sid = Some(vv.to_string());
            } else if kl == "content-length" {
                content_len = vv.parse().ok();
            }
        }
    }

    let mut resp_body = Vec::new();
    if let Some(len) = content_len {
        resp_body.resize(len, 0);
        reader.read_exact(&mut resp_body).map_err(|e| e.to_string())?;
    } else {
        reader.read_to_end(&mut resp_body).map_err(|e| e.to_string())?;
    }

    Ok((status, next_sid, resp_body))
}

fn write_stdout_line(value: &Value) -> io::Result<()> {
    let stdout = io::stdout();
    let mut out = stdout.lock();
    let line = serde_json::to_string(value).unwrap_or_default();
    out.write_all(line.as_bytes())?;
    out.write_all(b"\n")?;
    out.flush()
}

/// Intercepts `Aura.exe mcp-stdio` before Tauri / CLI startup.
/// Strictly speaks newline-delimited JSON-RPC over stdin/stdout (no AttachConsole).
pub fn try_run_stdio() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) != Some("mcp-stdio") {
        return;
    }

    let token = parse_arg_value(&args, "--token")
        .or_else(|| std::env::var("AURA_MCP_TOKEN").ok())
        .unwrap_or_default()
        .trim()
        .to_string();

    if token.is_empty() {
        let _ = writeln!(io::stderr(), "aura mcp-stdio: missing AURA_MCP_TOKEN or --token");
        std::process::exit(2);
    }

    let port = parse_arg_value(&args, "--port")
        .and_then(|s| s.parse::<u16>().ok())
        .or_else(|| {
            parse_arg_value(&args, "--url").and_then(|u| parse_port_from_url(&u))
        })
        .or_else(|| {
            std::env::var("AURA_MCP_PORT")
                .ok()
                .and_then(|s| s.parse::<u16>().ok())
        })
        .unwrap_or_else(|| {
            let cfg = config::load_config(&crate::storage::resolve_data_dir());
            if cfg.port > 0 { cfg.port } else { DEFAULT_MCP_PORT }
        });

    let stdin = io::stdin();
    let mut session_id: Option<String> = None;

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed_id = serde_json::from_str::<Value>(trimmed)
            .ok()
            .and_then(|v| v.get("id").cloned());

        match forward_post(port, &token, session_id.as_deref(), trimmed) {
            Ok((status, next_sid, resp_body)) => {
                if let Some(sid) = next_sid {
                    session_id = Some(sid);
                }
                if status == 202 || resp_body.is_empty() {
                    continue;
                }
                if status == 200 {
                    if let Ok(val) = serde_json::from_slice::<Value>(&resp_body) {
                        if write_stdout_line(&val).is_err() {
                            break;
                        }
                    } else if let Some(id) = parsed_id {
                        let _ = write_stdout_line(&json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32603, "message": "服务返回了无效 JSON" }
                        }));
                    }
                } else {
                    let msg = String::from_utf8_lossy(&resp_body).trim().to_string();
                    if let Some(id) = parsed_id {
                        let _ = write_stdout_line(&json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32000, "message": format!("HTTP {status}: {msg}") }
                        }));
                    } else {
                        let _ = writeln!(io::stderr(), "aura mcp-stdio: HTTP {status}: {msg}");
                    }
                }
            }
            Err(e) => {
                if let Some(id) = parsed_id {
                    let _ = write_stdout_line(&json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32000, "message": e }
                    }));
                } else {
                    let _ = writeln!(io::stderr(), "aura mcp-stdio: {e}");
                }
            }
        }
    }

    std::process::exit(0);
}
