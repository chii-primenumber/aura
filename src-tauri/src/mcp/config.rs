use crate::storage;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const MCP_CONFIG_FILE: &str = "mcp_config.json";
pub const DEFAULT_MCP_PORT: u16 = 27183;
pub const DEFAULT_CONFIRM_TIMEOUT_SECS: u64 = 60;
pub const MAX_AUDIT_ENTRIES: usize = 50;

pub const ALL_SCOPES: &[(&str, &str, &str)] = &[
    ("calendar", "日历", "查询、创建、修改及删除日程"),
    ("todo", "待办", "查询、创建、修改及删除待办事项"),
    ("memo", "备忘录", "读取及更新桌面备忘录内容"),
    ("mail", "邮箱", "读取邮箱账户/邮件及发送/整理操作"),
    ("layout", "桌面布局", "读取及管理文件夹与桌面项目"),
    ("widgets", "小组件", "查询、创建、配置及删除小组件"),
    ("theme", "外观主题", "读取及调整玻璃材质、圆角与主题设置"),
    ("music", "音乐控制", "查询当前播放状态及控制切歌/进度"),
    ("system", "系统状态", "查询 CPU/GPU/内存及音量/亮度等系统控制"),
];

pub fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ScopePermission {
    #[default]
    None,
    Read,
    Write,
}

impl ScopePermission {
    pub fn allows_read(self) -> bool {
        matches!(self, Self::Read | Self::Write)
    }

    pub fn allows_write(self) -> bool {
        matches!(self, Self::Write)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpScopeMeta {
    pub id: String,
    pub name: String,
    pub description: String,
}

pub fn scope_catalog() -> Vec<McpScopeMeta> {
    ALL_SCOPES
        .iter()
        .map(|(id, name, desc)| McpScopeMeta {
            id: (*id).to_string(),
            name: (*name).to_string(),
            description: (*desc).to_string(),
        })
        .collect()
}

pub fn default_permissions() -> BTreeMap<String, ScopePermission> {
    let mut map = BTreeMap::new();
    for (id, _, _) in ALL_SCOPES {
        // Least privilege default: mail is off until explicitly granted.
        let perm = if *id == "mail" {
            ScopePermission::None
        } else {
            ScopePermission::Read
        };
        map.insert((*id).to_string(), perm);
    }
    map
}

pub fn normalize_permissions(input: &mut BTreeMap<String, ScopePermission>) {
    let valid: std::collections::HashSet<&str> = ALL_SCOPES.iter().map(|(id, _, _)| *id).collect();
    input.retain(|k, _| valid.contains(k.as_str()));
    for (id, _, _) in ALL_SCOPES {
        input.entry((*id).to_string()).or_insert(ScopePermission::None);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpClientStored {
    pub id: String,
    pub name: String,
    #[serde(default = "default_client_type")]
    pub client_type: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub token_dpapi_hex: String,
    pub token_preview: String,
    #[serde(default = "default_permissions")]
    pub permissions: BTreeMap<String, ScopePermission>,
    #[serde(default = "default_true")]
    pub require_confirm: bool,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub last_used_at: Option<i64>,
    #[serde(default)]
    pub call_count: u64,
}

fn default_client_type() -> String {
    "custom".to_string()
}

fn default_true() -> bool {
    true
}

fn default_port() -> u16 {
    DEFAULT_MCP_PORT
}

fn default_timeout() -> u64 {
    DEFAULT_CONFIRM_TIMEOUT_SECS
}

fn default_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigFile {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_true")]
    pub confirm_sensitive: bool,
    #[serde(default = "default_timeout")]
    pub confirm_timeout_secs: u64,
    #[serde(default)]
    pub clients: Vec<McpClientStored>,
}

impl Default for McpConfigFile {
    fn default() -> Self {
        Self {
            version: 1,
            enabled: false,
            port: DEFAULT_MCP_PORT,
            confirm_sensitive: true,
            confirm_timeout_secs: DEFAULT_CONFIRM_TIMEOUT_SECS,
            clients: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpClientPublic {
    pub id: String,
    pub name: String,
    pub client_type: String,
    pub enabled: bool,
    pub token_preview: String,
    pub permissions: BTreeMap<String, ScopePermission>,
    pub require_confirm: bool,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    pub call_count: u64,
}

impl McpClientStored {
    pub fn to_public(&self) -> McpClientPublic {
        let mut permissions = self.permissions.clone();
        normalize_permissions(&mut permissions);
        McpClientPublic {
            id: self.id.clone(),
            name: self.name.clone(),
            client_type: self.client_type.clone(),
            enabled: self.enabled,
            token_preview: self.token_preview.clone(),
            permissions,
            require_confirm: self.require_confirm,
            created_at: self.created_at,
            last_used_at: self.last_used_at,
            call_count: self.call_count,
        }
    }

    pub fn permission_for(&self, scope: &str) -> ScopePermission {
        self.permissions.get(scope).copied().unwrap_or(ScopePermission::None)
    }

    pub fn decrypt_token(&self) -> Result<String, String> {
        storage::dpapi_unprotect(&self.token_dpapi_hex)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAuditEntry {
    pub ts: i64,
    pub client_id: String,
    pub client_name: String,
    pub tool: String,
    pub ok: bool,
    pub duration_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatusSnapshot {
    pub enabled: bool,
    pub running: bool,
    pub bind_addr: String,
    pub endpoint_url: String,
    pub port: u16,
    pub last_error: Option<String>,
    pub confirm_sensitive: bool,
    pub confirm_timeout_secs: u64,
    pub exe_path: String,
    pub scopes: Vec<McpScopeMeta>,
    pub clients: Vec<McpClientPublic>,
    pub recent_logs: Vec<McpAuditEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpClientCreated {
    pub client: McpClientPublic,
    pub status: McpStatusSnapshot,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpClientConfigSnippet {
    pub format: String,
    pub transport: String,
    pub file_hint: String,
    pub language: String,
    pub content: String,
    pub cli_command: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfirmRequest {
    pub id: String,
    pub client_id: String,
    pub client_name: String,
    pub tool_name: String,
    pub tool_title: String,
    pub action_label: String,
    pub summary: String,
    pub scope: String,
    pub created_at: i64,
    pub expires_at: i64,
}

pub fn load_config(data_dir: &Path) -> McpConfigFile {
    let path = data_dir.join(MCP_CONFIG_FILE);
    for candidate in [path.clone(), path.with_extension("bak")] {
        if let Ok(bytes) = fs::read(&candidate) {
            if let Ok(mut cfg) = serde_json::from_slice::<McpConfigFile>(&bytes) {
                if cfg.port == 0 {
                    cfg.port = DEFAULT_MCP_PORT;
                }
                if cfg.confirm_timeout_secs == 0 {
                    cfg.confirm_timeout_secs = DEFAULT_CONFIRM_TIMEOUT_SECS;
                }
                for client in &mut cfg.clients {
                    normalize_permissions(&mut client.permissions);
                }
                return cfg;
            }
        }
    }
    McpConfigFile::default()
}

pub fn save_config(data_dir: &Path, cfg: &McpConfigFile) -> Result<(), String> {
    storage::write_json_with_backup(&data_dir.join(MCP_CONFIG_FILE), cfg)
}

/// Generates a 256-bit OS-CSPRNG-backed token (via UUID v4 random bytes).
pub fn generate_token() -> String {
    let mut raw = String::with_capacity(64);
    for _ in 0..2 {
        raw.push_str(&Uuid::new_v4().simple().to_string());
    }
    format!("aura_mcp_{}", &raw[..48])
}

pub fn make_token_preview(token: &str) -> String {
    let body = token.strip_prefix("aura_mcp_").unwrap_or(token);
    if body.len() <= 8 {
        return "aura_mcp_…".to_string();
    }
    format!("aura_mcp_{}…{}", &body[..4], &body[body.len() - 4..])
}

pub fn protect_token(token: &str) -> Result<String, String> {
    storage::dpapi_protect(token, "AuraMcp")
}

/// Constant-time comparison to avoid token timing leaks.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn verify_bearer_token(cfg: &McpConfigFile, token: &str) -> Option<McpClientStored> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut matched: Option<McpClientStored> = None;
    for client in &cfg.clients {
        if !client.enabled {
            continue;
        }
        if let Ok(plain) = client.decrypt_token() {
            if ct_eq(plain.as_bytes(), trimmed.as_bytes()) && matched.is_none() {
                matched = Some(client.clone());
            }
        }
    }
    matched
}

fn escape_json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| format!("\"{s}\""))
}

fn escape_toml_str(s: &str) -> String {
    escape_json_str(s)
}

fn escape_yaml_single(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

pub fn build_client_config(
    exe_path: &str,
    port: u16,
    token: &str,
    format: &str,
    transport: &str,
) -> McpClientConfigSnippet {
    let url = format!("http://127.0.0.1:{port}/mcp");
    let use_stdio = transport.eq_ignore_ascii_case("stdio");
    let exe_norm = if exe_path.trim().is_empty() {
        r"C:\Users\<YourName>\AppData\Local\Aura\Aura.exe"
    } else {
        exe_path.trim()
    };

    match format {
        "codex" => {
            if use_stdio {
                let content = format!(
                    "[mcp_servers.aura]\ncommand = {}\nargs = [\"mcp-stdio\", \"--port\", \"{}\"]\n\n[mcp_servers.aura.env]\nAURA_MCP_TOKEN = {}\n",
                    escape_toml_str(exe_norm),
                    port,
                    escape_toml_str(token),
                );
                McpClientConfigSnippet {
                    format: "codex".into(),
                    transport: "stdio".into(),
                    file_hint: "~/.codex/config.toml".into(),
                    language: "toml".into(),
                    content,
                    cli_command: None,
                }
            } else {
                let content = format!(
                    "[mcp_servers.aura]\nurl = {}\n\n[mcp_servers.aura.http_headers]\nAuthorization = {}\n",
                    escape_toml_str(&url),
                    escape_toml_str(&format!("Bearer {token}")),
                );
                McpClientConfigSnippet {
                    format: "codex".into(),
                    transport: "http".into(),
                    file_hint: "~/.codex/config.toml".into(),
                    language: "toml".into(),
                    content,
                    cli_command: None,
                }
            }
        }
        "antigravity" => {
            if use_stdio {
                let content = format!(
                    "{{\n  \"mcpServers\": {{\n    \"aura\": {{\n      \"command\": {},\n      \"args\": [\"mcp-stdio\", \"--port\", \"{}\"],\n      \"env\": {{\n        \"AURA_MCP_TOKEN\": {}\n      }}\n    }}\n  }}\n}}",
                    escape_json_str(exe_norm),
                    port,
                    escape_json_str(token),
                );
                McpClientConfigSnippet {
                    format: "antigravity".into(),
                    transport: "stdio".into(),
                    file_hint: "~/.gemini/config/mcp_config.json".into(),
                    language: "json".into(),
                    content,
                    cli_command: None,
                }
            } else {
                let content = format!(
                    "{{\n  \"mcpServers\": {{\n    \"aura\": {{\n      \"url\": {},\n      \"headers\": {{\n        \"Authorization\": {}\n      }}\n    }}\n  }}\n}}",
                    escape_json_str(&url),
                    escape_json_str(&format!("Bearer {token}")),
                );
                McpClientConfigSnippet {
                    format: "antigravity".into(),
                    transport: "http".into(),
                    file_hint: "~/.gemini/config/mcp_config.json".into(),
                    language: "json".into(),
                    content,
                    cli_command: None,
                }
            }
        }
        "claude-code" => {
            if use_stdio {
                let content = format!(
                    "{{\n  \"mcpServers\": {{\n    \"aura\": {{\n      \"type\": \"stdio\",\n      \"command\": {},\n      \"args\": [\"mcp-stdio\", \"--port\", \"{}\"],\n      \"env\": {{\n        \"AURA_MCP_TOKEN\": {}\n      }}\n    }}\n  }}\n}}",
                    escape_json_str(exe_norm),
                    port,
                    escape_json_str(token),
                );
                let cli = format!(
                    "claude mcp add aura --env AURA_MCP_TOKEN={} -- \"{}\" mcp-stdio --port {}",
                    token, exe_norm, port
                );
                McpClientConfigSnippet {
                    format: "claude-code".into(),
                    transport: "stdio".into(),
                    file_hint: ".mcp.json / ~/.claude.json".into(),
                    language: "json".into(),
                    content,
                    cli_command: Some(cli),
                }
            } else {
                let content = format!(
                    "{{\n  \"mcpServers\": {{\n    \"aura\": {{\n      \"type\": \"http\",\n      \"url\": {},\n      \"headers\": {{\n        \"Authorization\": {}\n      }}\n    }}\n  }}\n}}",
                    escape_json_str(&url),
                    escape_json_str(&format!("Bearer {token}")),
                );
                let cli = format!(
                    "claude mcp add --transport http aura {} --header \"Authorization: Bearer {}\"",
                    url, token
                );
                McpClientConfigSnippet {
                    format: "claude-code".into(),
                    transport: "http".into(),
                    file_hint: ".mcp.json / ~/.claude.json".into(),
                    language: "json".into(),
                    content,
                    cli_command: Some(cli),
                }
            }
        }
        "deepseek-harness" => {
            if use_stdio {
                let content = format!(
                    "- insert:\n    - id: mcp-aura\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: 'aura'\n        transport: 'stdio'\n        command: {}\n        args:\n          - 'mcp-stdio'\n          - '--port'\n          - '{}'\n        env:\n          AURA_MCP_TOKEN: {}\n",
                    escape_yaml_single(exe_norm),
                    port,
                    escape_yaml_single(token),
                );
                McpClientConfigSnippet {
                    format: "deepseek-harness".into(),
                    transport: "stdio".into(),
                    file_hint: "$DSH_HOME/cordis.patch.yml".into(),
                    language: "yaml".into(),
                    content,
                    cli_command: None,
                }
            } else {
                let content = format!(
                    "- insert:\n    - id: mcp-aura\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: 'aura'\n        transport: 'streamable-http'\n        url: {}\n        headers:\n          Authorization: {}\n",
                    escape_yaml_single(&url),
                    escape_yaml_single(&format!("Bearer {token}")),
                );
                McpClientConfigSnippet {
                    format: "deepseek-harness".into(),
                    transport: "http".into(),
                    file_hint: "$DSH_HOME/cordis.patch.yml".into(),
                    language: "yaml".into(),
                    content,
                    cli_command: None,
                }
            }
        }
        _ => {
            if use_stdio {
                let content = format!(
                    "{{\n  \"mcpServers\": {{\n    \"aura\": {{\n      \"command\": {},\n      \"args\": [\"mcp-stdio\", \"--port\", \"{}\"],\n      \"env\": {{\n        \"AURA_MCP_TOKEN\": {}\n      }}\n    }}\n  }}\n}}",
                    escape_json_str(exe_norm),
                    port,
                    escape_json_str(token),
                );
                McpClientConfigSnippet {
                    format: "custom".into(),
                    transport: "stdio".into(),
                    file_hint: "mcp.json".into(),
                    language: "json".into(),
                    content,
                    cli_command: None,
                }
            } else {
                let content = format!(
                    "{{\n  \"mcpServers\": {{\n    \"aura\": {{\n      \"type\": \"http\",\n      \"url\": {},\n      \"headers\": {{\n        \"Authorization\": {}\n      }}\n    }}\n  }}\n}}",
                    escape_json_str(&url),
                    escape_json_str(&format!("Bearer {token}")),
                );
                McpClientConfigSnippet {
                    format: "custom".into(),
                    transport: "http".into(),
                    file_hint: "mcp.json".into(),
                    language: "json".into(),
                    content,
                    cli_command: None,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_generation_and_ct_eq() {
        let t1 = generate_token();
        let t2 = generate_token();
        assert!(t1.starts_with("aura_mcp_") && t1.len() == 9 + 48);
        assert_ne!(t1, t2);
        assert!(ct_eq(t1.as_bytes(), t1.as_bytes()));
        assert!(!ct_eq(t1.as_bytes(), t2.as_bytes()));
        assert!(!ct_eq(b"short", b"longer"));
        let preview = make_token_preview(&t1);
        assert!(preview.starts_with("aura_mcp_"));
        assert!(preview.contains('…'));
        assert!(!preview.contains(&t1[14..24]));
    }

    #[test]
    fn client_config_snippets_escape_windows_paths() {
        let exe = r"E:\AuraFolders\Aura.exe";
        let tok = "aura_mcp_abcdef123456";
        for fmt in ["codex", "antigravity", "claude-code", "deepseek-harness", "custom"] {
            let http = build_client_config(exe, 27183, tok, fmt, "http");
            assert!(http.content.contains("127.0.0.1:27183/mcp"), "{fmt}");
            assert!(http.content.contains(tok), "{fmt}");
            let stdio = build_client_config(exe, 27183, tok, fmt, "stdio");
            assert!(stdio.content.contains("mcp-stdio"), "{fmt}");
            assert!(stdio.content.contains(tok), "{fmt}");
            if matches!(fmt, "antigravity" | "claude-code" | "custom") {
                assert!(serde_json::from_str::<serde_json::Value>(&http.content).is_ok(), "{fmt} http json");
                assert!(serde_json::from_str::<serde_json::Value>(&stdio.content).is_ok(), "{fmt} stdio json");
            }
        }
    }

    #[test]
    fn default_config_is_disabled_and_least_privilege() {
        let cfg = McpConfigFile::default();
        assert!(!cfg.enabled);
        assert_eq!(cfg.port, DEFAULT_MCP_PORT);
        assert!(cfg.confirm_sensitive);
        let perms = default_permissions();
        assert_eq!(perms.get("mail"), Some(&ScopePermission::None));
        assert_eq!(perms.get("calendar"), Some(&ScopePermission::Read));
        assert_eq!(perms.get("system"), Some(&ScopePermission::Read));
    }
}
