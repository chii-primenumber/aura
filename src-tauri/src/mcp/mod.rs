pub mod config;
pub mod http;
pub mod registry;
pub mod stdio;
pub mod tools_desktop;
pub mod tools_mail;
pub mod tools_memo;
pub mod tools_planner;
pub mod tools_system;

use config::{
    McpClientConfigSnippet, McpClientCreated, McpClientStored, McpConfirmRequest,
    McpStatusSnapshot, ScopePermission,
};
use http::{McpRuntimeState, RunningServer};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

pub use stdio::try_run_stdio;

struct McpManager {
    state: Arc<Mutex<McpRuntimeState>>,
    server: Mutex<Option<RunningServer>>,
}

static MCP_MANAGER: OnceLock<McpManager> = OnceLock::new();

fn current_exe_path() -> String {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| r"C:\Users\<YourName>\AppData\Local\Aura\Aura.exe".to_string())
}

fn build_status(mgr: &McpManager) -> Result<McpStatusSnapshot, String> {
    let running_port = mgr.server.lock().ok().and_then(|s| s.as_ref().map(|r| r.port));
    let st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
    let port = running_port.unwrap_or(st.config.port);
    let running = running_port.is_some();
    Ok(McpStatusSnapshot {
        enabled: st.config.enabled,
        running,
        bind_addr: format!("127.0.0.1:{port}"),
        endpoint_url: format!("http://127.0.0.1:{port}/mcp"),
        port: st.config.port,
        last_error: st.last_error.clone(),
        confirm_sensitive: st.config.confirm_sensitive,
        confirm_timeout_secs: st.config.confirm_timeout_secs,
        exe_path: current_exe_path(),
        scopes: config::scope_catalog(),
        clients: st.config.clients.iter().map(McpClientStored::to_public).collect(),
        recent_logs: st.audit_logs.iter().cloned().collect(),
    })
}

fn sync_server_lifecycle(mgr: &McpManager) {
    let (should_run, target_port) = {
        let Ok(st) = mgr.state.lock() else {
            return;
        };
        (st.config.enabled, st.config.port)
    };

    let Ok(mut srv_guard) = mgr.server.lock() else {
        return;
    };

    if !should_run {
        if let Some(mut srv) = srv_guard.take() {
            srv.stop();
        }
        if let Ok(mut st) = mgr.state.lock() {
            st.last_error = None;
            st.sessions.clear();
        }
        return;
    }

    if let Some(srv) = srv_guard.as_ref() {
        if srv.port == target_port {
            return;
        }
    }

    if let Some(mut prev) = srv_guard.take() {
        prev.stop();
    }

    match http::start_server(target_port, Arc::clone(&mgr.state)) {
        Ok(srv) => {
            *srv_guard = Some(srv);
            if let Ok(mut st) = mgr.state.lock() {
                st.last_error = None;
            }
        }
        Err(err) => {
            if let Ok(mut st) = mgr.state.lock() {
                st.last_error = Some(err);
            }
        }
    }
}

pub fn init(app: AppHandle, rt: Arc<crate::SharedRuntime>) {
    let data_dir = rt.data_dir();
    let cfg = config::load_config(&data_dir);
    let state = Arc::new(Mutex::new(McpRuntimeState {
        data_dir,
        config: cfg,
        app: Some(app),
        rt: Some(rt),
        registry: Arc::new(registry::build_default_registry()),
        sessions: HashMap::new(),
        pending: HashMap::new(),
        audit_logs: VecDeque::new(),
        last_error: None,
    }));
    let mgr = McpManager {
        state,
        server: Mutex::new(None),
    };
    if MCP_MANAGER.set(mgr).is_ok() {
        // Default OFF: starts zero sockets/threads unless enabled in mcp_config.json.
        if let Some(m) = MCP_MANAGER.get() {
            sync_server_lifecycle(m);
        }
    }
}

pub fn set_data_dir(new_dir: PathBuf) {
    let Some(mgr) = MCP_MANAGER.get() else {
        return;
    };
    let next_cfg = config::load_config(&new_dir);
    if let Ok(mut st) = mgr.state.lock() {
        st.data_dir = new_dir;
        st.config = next_cfg;
        st.sessions.clear();
    }
    sync_server_lifecycle(mgr);
}

pub fn shutdown() {
    let Some(mgr) = MCP_MANAGER.get() else {
        return;
    };
    if let Ok(mut st) = mgr.state.lock() {
        for (_, pending) in st.pending.drain() {
            let _ = pending.tx.try_send(false);
        }
        st.sessions.clear();
    }
    if let Ok(mut srv_guard) = mgr.server.lock() {
        if let Some(mut srv) = srv_guard.take() {
            srv.stop();
        }
    }
}

#[tauri::command]
pub fn mcp_get_status() -> Result<McpStatusSnapshot, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    build_status(mgr)
}

#[tauri::command]
pub fn mcp_set_server_config(
    enabled: bool,
    port: u16,
    confirm_sensitive: bool,
    confirm_timeout_secs: u64,
) -> Result<McpStatusSnapshot, String> {
    if port < 1024 {
        return Err("端口须在 1024 到 65535 之间".into());
    }
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    {
        let mut st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        st.config.enabled = enabled;
        st.config.port = port;
        st.config.confirm_sensitive = confirm_sensitive;
        st.config.confirm_timeout_secs = confirm_timeout_secs.clamp(10, 300);
        config::save_config(&st.data_dir, &st.config)?;
    }
    sync_server_lifecycle(mgr);
    build_status(mgr)
}

#[tauri::command]
pub fn mcp_create_client(name: String, client_type: String) -> Result<McpClientCreated, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("客户端名称不能为空".into());
    }
    let token = config::generate_token();
    let encrypted = config::protect_token(&token)?;
    let preview = config::make_token_preview(&token);
    let client = McpClientStored {
        id: Uuid::new_v4().to_string(),
        name: trimmed.to_string(),
        client_type: if client_type.trim().is_empty() {
            "custom".into()
        } else {
            client_type.trim().to_string()
        },
        enabled: true,
        token_dpapi_hex: encrypted,
        token_preview: preview,
        permissions: config::default_permissions(),
        require_confirm: true,
        created_at: config::now_unix_secs(),
        last_used_at: None,
        call_count: 0,
    };
    let public = client.to_public();
    {
        let mut st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        st.config.clients.push(client);
        config::save_config(&st.data_dir, &st.config)?;
    }
    Ok(McpClientCreated {
        client: public,
        status: build_status(mgr)?,
    })
}

#[tauri::command]
pub fn mcp_update_client(
    client_id: String,
    name: Option<String>,
    enabled: Option<bool>,
    permissions: Option<BTreeMap<String, ScopePermission>>,
    require_confirm: Option<bool>,
) -> Result<McpStatusSnapshot, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    {
        let mut st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        let client = st
            .config
            .clients
            .iter_mut()
            .find(|c| c.id == client_id)
            .ok_or("未找到该客户端")?;
        if let Some(n) = name {
            let trimmed = n.trim();
            if !trimmed.is_empty() {
                client.name = trimmed.to_string();
            }
        }
        if let Some(e) = enabled {
            client.enabled = e;
        }
        if let Some(mut p) = permissions {
            config::normalize_permissions(&mut p);
            client.permissions = p;
        }
        if let Some(rc) = require_confirm {
            client.require_confirm = rc;
        }
        config::save_config(&st.data_dir, &st.config)?;
    }
    build_status(mgr)
}

#[tauri::command]
pub fn mcp_rotate_client_token(client_id: String) -> Result<McpStatusSnapshot, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    let token = config::generate_token();
    let encrypted = config::protect_token(&token)?;
    let preview = config::make_token_preview(&token);
    {
        let mut st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        let client = st
            .config
            .clients
            .iter_mut()
            .find(|c| c.id == client_id)
            .ok_or("未找到该客户端")?;
        client.token_dpapi_hex = encrypted;
        client.token_preview = preview;
        st.sessions.retain(|_, cid| cid != &client_id);
        config::save_config(&st.data_dir, &st.config)?;
    }
    build_status(mgr)
}

#[tauri::command]
pub fn mcp_delete_client(client_id: String) -> Result<McpStatusSnapshot, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    {
        let mut st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        let before = st.config.clients.len();
        st.config.clients.retain(|c| c.id != client_id);
        if st.config.clients.len() == before {
            return Err("未找到该客户端".into());
        }
        st.sessions.retain(|_, cid| cid != &client_id);
        config::save_config(&st.data_dir, &st.config)?;
    }
    build_status(mgr)
}

#[tauri::command]
pub fn mcp_get_client_config(
    client_id: String,
    format: String,
    transport: String,
) -> Result<McpClientConfigSnippet, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    let (port, token) = {
        let st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        let client = st
            .config
            .clients
            .iter()
            .find(|c| c.id == client_id)
            .ok_or("未找到该客户端")?;
        (st.config.port, client.decrypt_token()?)
    };
    Ok(config::build_client_config(
        &current_exe_path(),
        port,
        &token,
        &format,
        &transport,
    ))
}

#[tauri::command]
pub fn mcp_resolve_confirmation(id: String, approved: bool) -> Result<(), String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    let app_opt = {
        let mut st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
        let entry = st.pending.remove(&id).ok_or("确认请求已过期或已处理")?;
        let _ = entry.tx.try_send(approved);
        st.app.clone()
    };
    if let Some(app) = app_opt {
        let _ = app.emit("aura://mcp-confirm-resolved", serde_json::json!({ "id": id }));
    }
    Ok(())
}

#[tauri::command]
pub fn mcp_list_pending_confirmations() -> Result<Vec<McpConfirmRequest>, String> {
    let mgr = MCP_MANAGER.get().ok_or("MCP 服务未初始化")?;
    let st = mgr.state.lock().map_err(|_| "MCP 状态锁失败")?;
    Ok(st.pending.values().map(|p| p.info.clone()).collect())
}
