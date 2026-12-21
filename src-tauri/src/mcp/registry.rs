use super::config::{McpClientStored, ScopePermission};
use crate::SharedRuntime;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::AppHandle;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessLevel {
    Read,
    Write,
}

#[derive(Clone, Copy)]
pub enum SensitiveCheck {
    Never,
    Always(&'static str),
    Dynamic(fn(&Value) -> Option<String>),
}

#[derive(Debug, Clone, Copy)]
pub struct ToolAnnotations {
    pub read_only: bool,
    pub destructive: bool,
    pub idempotent: bool,
    pub open_world: bool,
}

impl ToolAnnotations {
    pub const fn read_only() -> Self {
        Self {
            read_only: true,
            destructive: false,
            idempotent: true,
            open_world: false,
        }
    }

    pub const fn write() -> Self {
        Self {
            read_only: false,
            destructive: false,
            idempotent: false,
            open_world: false,
        }
    }

    pub const fn write_idempotent() -> Self {
        Self {
            read_only: false,
            destructive: false,
            idempotent: true,
            open_world: false,
        }
    }

    pub const fn destructive() -> Self {
        Self {
            read_only: false,
            destructive: true,
            idempotent: false,
            open_world: false,
        }
    }

    pub fn to_json(self) -> Value {
        json!({
            "readOnlyHint": self.read_only,
            "destructiveHint": self.destructive,
            "idempotentHint": self.idempotent,
            "openWorldHint": self.open_world,
        })
    }
}

pub struct ToolContext {
    pub app: Option<AppHandle>,
    pub rt: Option<Arc<SharedRuntime>>,
    #[allow(dead_code)]
    pub data_dir: PathBuf,
    #[allow(dead_code)]
    pub client_id: String,
    #[allow(dead_code)]
    pub client_name: String,
}

impl ToolContext {
    pub fn require_app_rt(&self) -> Result<(&AppHandle, &Arc<SharedRuntime>), String> {
        let app = self.app.as_ref().ok_or("Aura 应用句柄未就绪")?;
        let rt = self.rt.as_ref().ok_or("Aura 运行时未就绪")?;
        Ok((app, rt))
    }

    pub fn emit_live_refresh(&self, channel: &str) {
        if let Some(app) = &self.app {
            use tauri::Emitter;
            let _ = app.emit("aura://live-refresh", channel);
        }
    }
}

pub struct ToolDef {
    pub name: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub scope: &'static str,
    pub access: AccessLevel,
    pub sensitive: SensitiveCheck,
    pub annotations: ToolAnnotations,
    pub input_schema: fn() -> Value,
    pub summary: fn(&Value) -> String,
    pub handler: fn(&ToolContext, Value) -> Result<Value, String>,
}

impl ToolDef {
    pub fn sensitive_label(&self, args: &Value) -> Option<String> {
        match self.sensitive {
            SensitiveCheck::Never => None,
            SensitiveCheck::Always(label) => Some(label.to_string()),
            SensitiveCheck::Dynamic(check) => check(args),
        }
    }

    pub fn to_mcp_json(&self) -> Value {
        json!({
            "name": self.name,
            "title": self.title,
            "description": self.description,
            "inputSchema": (self.input_schema)(),
            "annotations": self.annotations.to_json(),
        })
    }
}

pub struct ResourceDef {
    pub uri: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub mime_type: &'static str,
    pub scope: &'static str,
    pub handler: fn(&ToolContext) -> Result<Value, String>,
}

impl ResourceDef {
    pub fn to_mcp_json(&self) -> Value {
        json!({
            "uri": self.uri,
            "name": self.name,
            "description": self.description,
            "mimeType": self.mime_type,
        })
    }
}

pub fn client_allows(client: &McpClientStored, scope: &str, access: AccessLevel) -> bool {
    let perm: ScopePermission = client.permission_for(scope);
    match access {
        AccessLevel::Read => perm.allows_read(),
        AccessLevel::Write => perm.allows_write(),
    }
}

pub struct ToolRegistry {
    tools: Vec<ToolDef>,
    resources: Vec<ResourceDef>,
}

impl ToolRegistry {
    pub fn new() -> Self {
        Self {
            tools: Vec::new(),
            resources: Vec::new(),
        }
    }

    pub fn register_tool(&mut self, tool: ToolDef) {
        self.tools.push(tool);
    }

    pub fn register_resource(&mut self, res: ResourceDef) {
        self.resources.push(res);
    }

    pub fn find_tool(&self, name: &str) -> Option<&ToolDef> {
        self.tools.iter().find(|t| t.name == name)
    }

    pub fn find_resource(&self, uri: &str) -> Option<&ResourceDef> {
        self.resources.iter().find(|r| r.uri == uri)
    }

    pub fn list_tools_for(&self, client: &McpClientStored) -> Vec<Value> {
        self.tools
            .iter()
            .filter(|t| client_allows(client, t.scope, t.access))
            .map(ToolDef::to_mcp_json)
            .collect()
    }

    pub fn list_resources_for(&self, client: &McpClientStored) -> Vec<Value> {
        self.resources
            .iter()
            .filter(|r| client_allows(client, r.scope, AccessLevel::Read))
            .map(ResourceDef::to_mcp_json)
            .collect()
    }

    #[allow(dead_code)]
    pub fn all_tools(&self) -> &[ToolDef] {
        &self.tools
    }
}

pub fn build_default_registry() -> ToolRegistry {
    let mut reg = ToolRegistry::new();
    super::tools_planner::register(&mut reg);
    super::tools_memo::register(&mut reg);
    super::tools_mail::register(&mut reg);
    super::tools_desktop::register(&mut reg);
    super::tools_system::register(&mut reg);
    reg
}

pub fn default_summary(args: &Value) -> String {
    if args.is_null() || args.as_object().is_some_and(|m| m.is_empty()) {
        return "无参数".to_string();
    }
    let s = serde_json::to_string(args).unwrap_or_default();
    if s.chars().count() > 220 {
        let short: String = s.chars().take(220).collect();
        format!("{short}…")
    } else {
        s
    }
}
