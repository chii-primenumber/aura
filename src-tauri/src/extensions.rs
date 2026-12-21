use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::DialogExt;

use crate::storage::atomic_write;
use crate::SharedRuntime;

pub const CUSTOM_EXTENSIONS_SPEC: &str = include_str!("../../CUSTOM-EXTENSIONS.md");

const MAX_COPY_BYTES: u64 = 20 * 1024 * 1024;
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".vscode"];

pub const AURA_WIDGET_SDK_JS: &str = r#"(function () {
  if (window.AuraWidget && window.AuraWidget.__installed) return;

  var ctx = null;
  var listeners = [];
  var dragState = null;
  var INTERACTIVE_SEL = 'button, a, input, textarea, select, label, [role="button"], [role="slider"], [role="switch"], [contenteditable="true"], [contenteditable=""], [data-aura-no-drag]';

  function applyContextVars(c) {
    if (!c) return;
    var root = document.documentElement;
    if (!root) return;
    if (c.tone) root.setAttribute('data-aura-tone', c.tone);
    if (c.material) root.setAttribute('data-aura-material', c.material);
    var tokens = c.themeTokens || {};
    var keys = Object.keys(tokens);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.indexOf('--') === 0 && typeof tokens[k] === 'string') {
        root.style.setProperty(k, tokens[k]);
      }
    }
    var isDark = c.tone === 'dark';
    var ink = tokens['--md-sys-color-on-surface'];
    var muted = tokens['--md-sys-color-on-surface-variant'];
    if (c.material !== 'google') {
      ink = isDark ? 'rgba(255,255,255,0.95)' : 'rgba(18,24,38,0.92)';
      muted = isDark ? 'rgba(255,255,255,0.68)' : 'rgba(18,24,38,0.62)';
    }
    root.style.setProperty('--aura-tone', c.tone || 'dark');
    root.style.setProperty('--aura-material', c.material || 'liquid');
    if (ink) root.style.setProperty('--aura-ink', ink);
    if (muted) root.style.setProperty('--aura-muted', muted);
    root.style.setProperty('--aura-surface-tint', isDark ? 'rgba(255,255,255,0.10)' : 'rgba(18,24,38,0.08)');
    root.style.setProperty('--aura-radius', (typeof c.radius === 'number' ? c.radius : 24) + 'px');
    root.style.setProperty('--aura-cols', String(c.cols || 2));
    root.style.setProperty('--aura-rows', String(c.rows || 2));
    root.style.setProperty('--aura-width', (c.width || 0) + 'px');
    root.style.setProperty('--aura-height', (c.height || 0) + 'px');
  }

  function post(type, payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: type, payload: payload }, '*');
      }
    } catch (_) {}
  }

  function notifyListeners() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](ctx); } catch (e) { console.error(e); }
    }
  }

  window.addEventListener('message', function (evt) {
    if (evt.source !== window.parent) return;
    var data = evt.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'aura:context' && data.payload) {
      ctx = data.payload;
      applyContextVars(ctx);
      notifyListeners();
    }
  });

  function isInteractive(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return !!target.closest(INTERACTIVE_SEL);
  }

  document.addEventListener('contextmenu', function (e) {
    var t = e.target;
    if (t && typeof t.closest === 'function' && t.closest('[data-aura-context-menu="native"]')) {
      return;
    }
    e.preventDefault();
    post('aura:contextmenu', { clientX: e.clientX, clientY: e.clientY });
  });

  document.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || isInteractive(e.target)) return;
    if (ctx && ctx.sample) return;
    dragState = {
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      moved: false
    };
    try { document.documentElement.setPointerCapture(e.pointerId); } catch (_) {}
  });

  document.addEventListener('pointermove', function (e) {
    if (!dragState || dragState.pointerId !== e.pointerId) return;
    if (!(e.buttons & 1)) {
      if (dragState.moved) {
        post('aura:drag-end', { dx: e.screenX - dragState.startScreenX, dy: e.screenY - dragState.startScreenY, screenX: e.screenX, screenY: e.screenY, cancelled: true });
      }
      dragState = null;
      return;
    }
    var dx = e.screenX - dragState.startScreenX;
    var dy = e.screenY - dragState.startScreenY;
    if (!dragState.moved && Math.hypot(dx, dy) > 5) {
      dragState.moved = true;
      post('aura:drag-start', { screenX: dragState.startScreenX, screenY: dragState.startScreenY });
    }
    if (dragState.moved) {
      post('aura:drag-move', { dx: dx, dy: dy, screenX: e.screenX, screenY: e.screenY });
    }
  });

  function finishDrag(e, cancelled) {
    if (!dragState || (e && dragState.pointerId !== e.pointerId)) return;
    var st = dragState;
    dragState = null;
    if (st.moved) {
      var sx = e ? e.screenX : st.startScreenX;
      var sy = e ? e.screenY : st.startScreenY;
      post('aura:drag-end', { dx: sx - st.startScreenX, dy: sy - st.startScreenY, screenX: sx, screenY: sy, cancelled: !!cancelled });
    }
  }

  document.addEventListener('pointerup', function (e) { finishDrag(e, false); });
  document.addEventListener('pointercancel', function (e) { finishDrag(e, true); });
  window.addEventListener('blur', function () { finishDrag(null, true); });

  function cloneConfig(obj) {
    if (!obj || typeof obj !== 'object') return {};
    try { return JSON.parse(JSON.stringify(obj)); } catch (_) { return {}; }
  }

  function mergeConfig(patch) {
    var base = cloneConfig(ctx && ctx.config);
    if (patch && typeof patch === 'object') {
      var keys = Object.keys(patch);
      for (var i = 0; i < keys.length; i++) base[keys[i]] = patch[keys[i]];
    }
    return base;
  }

  window.AuraWidget = {
    __installed: true,
    getContext: function () { return ctx; },
    onContextChange: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      if (ctx) {
        try { fn(ctx); } catch (e) { console.error(e); }
      }
      return function () {
        var idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    },
    setConfig: function (patch) {
      var next = mergeConfig(patch);
      if (ctx) ctx.config = next;
      post('aura:set-config', { config: next, merge: true });
    },
    saveConfig: function (next) {
      var clean = cloneConfig(next);
      if (ctx) ctx.config = clean;
      post('aura:save-config', { config: clean });
    },
    openExternal: function (url) {
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        post('aura:open-external', { url: url });
      }
    },
    requestContextMenu: function (clientX, clientY) {
      post('aura:contextmenu', {
        clientX: typeof clientX === 'number' ? clientX : 12,
        clientY: typeof clientY === 'number' ? clientY : 12
      });
    },
    notify: function (message) {
      if (typeof message === 'string' && message.trim()) {
        post('aura:notify', { message: message.trim() });
      }
    }
  };

  function announceReady() {
    post('aura:ready', {});
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', announceReady, { once: true });
  } else {
    announceReady();
  }
})();
"#;

fn default_schema_version() -> u32 {
    1
}
fn default_version() -> String {
    "1.0.0".into()
}
fn default_true() -> bool {
    true
}
fn default_one() -> f64 {
    1.0
}
fn default_saturate() -> f64 {
    1.25
}
fn default_ink_mode() -> String {
    "auto".into()
}
fn default_cols_rows() -> i32 {
    2
}
fn default_min_dim() -> i32 {
    1
}
fn default_max_dim() -> i32 {
    6
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CustomMaterialTone {
    #[serde(default)]
    pub background: Option<String>,
    #[serde(default)]
    pub box_shadow: Option<String>,
    #[serde(default)]
    pub overlay_background: Option<String>,
    #[serde(default)]
    pub overlay_opacity: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomMaterialManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default = "default_true")]
    pub uses_wallpaper: bool,
    #[serde(default)]
    pub refraction: bool,
    #[serde(default = "default_one")]
    pub blur_factor: f64,
    #[serde(default = "default_one")]
    pub opacity_factor: f64,
    #[serde(default = "default_saturate")]
    pub saturate: f64,
    #[serde(default)]
    pub glint: bool,
    #[serde(default = "default_ink_mode")]
    pub ink_mode: String,
    #[serde(default)]
    pub corner_radius_css: Option<String>,
    #[serde(default)]
    pub light: CustomMaterialTone,
    #[serde(default)]
    pub dark: CustomMaterialTone,
    #[serde(default)]
    pub css_file: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomMaterialEntry {
    pub id: String,
    pub full_id: String,
    pub manifest: CustomMaterialManifest,
    pub css_content: Option<String>,
    pub dir_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetSize {
    pub cols: i32,
    pub rows: i32,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetStyle {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub shape_label: Option<String>,
    #[serde(default = "default_cols_rows")]
    pub default_cols: i32,
    #[serde(default = "default_cols_rows")]
    pub default_rows: i32,
    #[serde(default)]
    pub supported_sizes: Vec<CustomWidgetSize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetSelectOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetConfigField {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: String,
    #[serde(default)]
    pub default: Option<serde_json::Value>,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
    #[serde(default)]
    pub options: Vec<CustomWidgetSelectOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    #[serde(default = "default_version")]
    pub version: String,
    pub entry: String,
    #[serde(default = "default_true")]
    pub transparent: bool,
    #[serde(default = "default_cols_rows")]
    pub default_cols: i32,
    #[serde(default = "default_cols_rows")]
    pub default_rows: i32,
    #[serde(default = "default_min_dim")]
    pub min_cols: i32,
    #[serde(default = "default_min_dim")]
    pub min_rows: i32,
    #[serde(default = "default_max_dim")]
    pub max_cols: i32,
    #[serde(default = "default_max_dim")]
    pub max_rows: i32,
    #[serde(default)]
    pub styles: Vec<CustomWidgetStyle>,
    #[serde(default)]
    pub config_schema: Vec<CustomWidgetConfigField>,
    #[serde(default)]
    pub default_config: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetEntry {
    pub id: String,
    pub manifest: CustomWidgetManifest,
    pub entry_url: String,
    pub dir_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionError {
    pub kind: String,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionsSnapshot {
    pub revision: u64,
    pub materials_dir: String,
    pub widgets_dir: String,
    pub spec_path: String,
    pub materials: Vec<CustomMaterialEntry>,
    pub widgets: Vec<CustomWidgetEntry>,
    pub errors: Vec<ExtensionError>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSpecInfo {
    pub markdown: String,
    pub spec_path: String,
    pub materials_dir: String,
    pub widgets_dir: String,
}

pub fn extensions_root(data_dir: &Path) -> PathBuf {
    data_dir.join("extensions")
}

pub fn materials_dir(data_dir: &Path) -> PathBuf {
    extensions_root(data_dir).join("materials")
}

pub fn widgets_dir(data_dir: &Path) -> PathBuf {
    extensions_root(data_dir).join("widgets")
}

pub fn spec_file_path(data_dir: &Path) -> PathBuf {
    extensions_root(data_dir).join("SPEC.md")
}

pub fn is_valid_ext_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.len() < 2 || bytes.len() > 48 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

pub fn safe_join_inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim();
    if trimmed.is_empty() {
        return Err("路径不能为空".into());
    }
    if trimmed.contains('\0') || trimmed.contains('\\') || trimmed.starts_with('/') {
        return Err("非法相对路径".into());
    }
    let rel_path = Path::new(trimmed);
    if rel_path.is_absolute() {
        return Err("不允许绝对路径".into());
    }
    for comp in rel_path.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err("不允许路径穿越".into()),
        }
    }
    let joined = root.join(rel_path);
    let canon_root = fs::canonicalize(root).map_err(|e| format!("目录不可访问: {e}"))?;
    let canon_target = fs::canonicalize(&joined).map_err(|_| format!("文件不存在: {trimmed}"))?;
    if !canon_target.starts_with(&canon_root) {
        return Err("路径越界".into());
    }
    Ok(canon_target)
}

fn dir_size_limited(dir: &Path, acc: &mut u64, limit: u64) -> Result<(), String> {
    let rd = fs::read_dir(dir).map_err(|e| format!("无法读取目录: {e}"))?;
    for entry in rd.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name_s = name.to_string_lossy().to_lowercase();
        if path.is_dir() {
            if SKIP_DIRS.contains(&name_s.as_str()) {
                continue;
            }
            dir_size_limited(&path, acc, limit)?;
        } else if let Ok(meta) = entry.metadata() {
            *acc = acc.saturating_add(meta.len());
            if *acc > limit {
                return Err(format!("扩展目录超过大小上限（{} MB）", limit / (1024 * 1024)));
            }
        }
    }
    Ok(())
}

pub fn copy_dir_filtered(src: &Path, dst: &Path, max_bytes: u64) -> Result<(), String> {
    let mut total = 0u64;
    dir_size_limited(src, &mut total, max_bytes)?;
    fs::create_dir_all(dst).map_err(|e| format!("创建目标目录失败: {e}"))?;
    copy_dir_filtered_inner(src, dst, dst)
}

fn copy_dir_filtered_inner(src: &Path, dst: &Path, dst_root: &Path) -> Result<(), String> {
    let canon_dst_root = fs::canonicalize(dst_root).ok();
    let rd = fs::read_dir(src).map_err(|e| format!("读取源目录失败: {e}"))?;
    for entry in rd.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name_s = name.to_string_lossy().to_lowercase();
        if path.is_dir() {
            if SKIP_DIRS.contains(&name_s.as_str()) {
                continue;
            }
            if let (Some(root_c), Ok(cur_c)) = (&canon_dst_root, fs::canonicalize(&path)) {
                if cur_c == *root_c {
                    continue;
                }
            }
            let next_dst = dst.join(&name);
            fs::create_dir_all(&next_dst).map_err(|e| format!("创建子目录失败: {e}"))?;
            copy_dir_filtered_inner(&path, &next_dst, dst_root)?;
        } else if path.is_file() {
            let next_dst = dst.join(&name);
            fs::copy(&path, &next_dst).map_err(|e| format!("复制文件失败: {e}"))?;
        }
    }
    Ok(())
}

pub fn ensure_spec_file(data_dir: &Path) -> Result<PathBuf, String> {
    let root = extensions_root(data_dir);
    let _ = fs::create_dir_all(materials_dir(data_dir));
    let _ = fs::create_dir_all(widgets_dir(data_dir));
    let _ = fs::create_dir_all(&root);
    let spec_path = spec_file_path(data_dir);
    let need_write = fs::read_to_string(&spec_path)
        .map(|s| s != CUSTOM_EXTENSIONS_SPEC)
        .unwrap_or(true);
    if need_write {
        atomic_write(&spec_path, CUSTOM_EXTENSIONS_SPEC.as_bytes())
            .map_err(|e| format!("写入开发规范失败: {e}"))?;
    }
    Ok(spec_path)
}

fn normalize_widget_manifest(mut m: CustomWidgetManifest) -> CustomWidgetManifest {
    m.min_cols = m.min_cols.clamp(1, 12);
    m.min_rows = m.min_rows.clamp(1, 12);
    m.max_cols = m.max_cols.clamp(m.min_cols, 12);
    m.max_rows = m.max_rows.clamp(m.min_rows, 12);
    m.default_cols = m.default_cols.clamp(m.min_cols, m.max_cols);
    m.default_rows = m.default_rows.clamp(m.min_rows, m.max_rows);
    if !m.default_config.is_object() {
        m.default_config = serde_json::json!({});
    }
    if m.styles.is_empty() {
        let mut sizes = Vec::new();
        for &(c, r) in &[
            (m.default_cols, m.default_rows),
            (2, 1),
            (2, 2),
            (3, 2),
            (4, 2),
            (3, 3),
            (4, 3),
        ] {
            if c >= m.min_cols
                && c <= m.max_cols
                && r >= m.min_rows
                && r <= m.max_rows
                && !sizes.iter().any(|s: &CustomWidgetSize| s.cols == c && s.rows == r)
            {
                sizes.push(CustomWidgetSize {
                    cols: c,
                    rows: r,
                    label: Some(format!("{c}×{r}")),
                });
            }
        }
        m.styles.push(CustomWidgetStyle {
            id: "default".into(),
            name: m.name.clone(),
            shape_label: Some("自定义".into()),
            default_cols: m.default_cols,
            default_rows: m.default_rows,
            supported_sizes: sizes,
        });
    } else {
        for s in &mut m.styles {
            s.default_cols = s.default_cols.clamp(m.min_cols, m.max_cols);
            s.default_rows = s.default_rows.clamp(m.min_rows, m.max_rows);
            if s.supported_sizes.is_empty() {
                s.supported_sizes.push(CustomWidgetSize {
                    cols: s.default_cols,
                    rows: s.default_rows,
                    label: Some(format!("{}×{}", s.default_cols, s.default_rows)),
                });
            }
        }
    }
    m
}

pub fn normalize_material_manifest(mut m: CustomMaterialManifest) -> CustomMaterialManifest {
    m.blur_factor = m.blur_factor.clamp(0.0, 2.0);
    m.opacity_factor = m.opacity_factor.clamp(0.0, 2.0);
    m.saturate = m.saturate.clamp(0.5, 2.5);
    if !matches!(m.ink_mode.as_str(), "auto" | "light" | "dark") {
        m.ink_mode = "auto".into();
    }
    m
}

pub fn scan_extensions(data_dir: &Path, revision: u64) -> ExtensionsSnapshot {
    let mat_dir = materials_dir(data_dir);
    let wid_dir = widgets_dir(data_dir);
    let spec_path = ensure_spec_file(data_dir).unwrap_or_else(|_| spec_file_path(data_dir));

    let mut materials = Vec::new();
    let mut widgets = Vec::new();
    let mut errors = Vec::new();

    if let Ok(rd) = fs::read_dir(&mat_dir) {
        let mut dirs: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        dirs.sort();
        for dir in dirs {
            let folder_name = dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let manifest_path = dir.join("material.json");
            if !manifest_path.is_file() {
                errors.push(ExtensionError {
                    kind: "material".into(),
                    path: dir.to_string_lossy().into_owned(),
                    message: "缺少 material.json".into(),
                });
                continue;
            }
            let raw = match fs::read_to_string(&manifest_path) {
                Ok(s) => s,
                Err(e) => {
                    errors.push(ExtensionError {
                        kind: "material".into(),
                        path: manifest_path.to_string_lossy().into_owned(),
                        message: format!("读取失败: {e}"),
                    });
                    continue;
                }
            };
            let parsed: CustomMaterialManifest = match serde_json::from_str(&raw) {
                Ok(m) => m,
                Err(e) => {
                    errors.push(ExtensionError {
                        kind: "material".into(),
                        path: manifest_path.to_string_lossy().into_owned(),
                        message: format!("JSON 格式错误: {e}"),
                    });
                    continue;
                }
            };
            if !is_valid_ext_id(&parsed.id) {
                errors.push(ExtensionError {
                    kind: "material".into(),
                    path: manifest_path.to_string_lossy().into_owned(),
                    message: format!("非法材质 ID「{}」（仅限小写字母、数字和 -，长度 2~48）", parsed.id),
                });
                continue;
            }
            if parsed.name.trim().is_empty() {
                errors.push(ExtensionError {
                    kind: "material".into(),
                    path: manifest_path.to_string_lossy().into_owned(),
                    message: "材质 name 不能为空".into(),
                });
                continue;
            }
            if folder_name != parsed.id {
                errors.push(ExtensionError {
                    kind: "material".into(),
                    path: dir.to_string_lossy().into_owned(),
                    message: format!("目录名「{folder_name}」与 id「{}」不一致", parsed.id),
                });
                continue;
            }
            let manifest = normalize_material_manifest(parsed);
            let css_content = manifest.css_file.as_deref().and_then(|rel| {
                let p = safe_join_inside(&dir, rel).ok()?;
                fs::read_to_string(p).ok()
            });
            materials.push(CustomMaterialEntry {
                id: manifest.id.clone(),
                full_id: format!("custom:{}", manifest.id),
                manifest,
                css_content,
                dir_path: dir.to_string_lossy().into_owned(),
            });
        }
    }

    if let Ok(rd) = fs::read_dir(&wid_dir) {
        let mut dirs: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        dirs.sort();
        for dir in dirs {
            let folder_name = dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let manifest_path = dir.join("widget.json");
            if !manifest_path.is_file() {
                errors.push(ExtensionError {
                    kind: "widget".into(),
                    path: dir.to_string_lossy().into_owned(),
                    message: "缺少 widget.json".into(),
                });
                continue;
            }
            let raw = match fs::read_to_string(&manifest_path) {
                Ok(s) => s,
                Err(e) => {
                    errors.push(ExtensionError {
                        kind: "widget".into(),
                        path: manifest_path.to_string_lossy().into_owned(),
                        message: format!("读取失败: {e}"),
                    });
                    continue;
                }
            };
            let parsed: CustomWidgetManifest = match serde_json::from_str(&raw) {
                Ok(m) => m,
                Err(e) => {
                    errors.push(ExtensionError {
                        kind: "widget".into(),
                        path: manifest_path.to_string_lossy().into_owned(),
                        message: format!("JSON 格式错误: {e}"),
                    });
                    continue;
                }
            };
            if !is_valid_ext_id(&parsed.id) {
                errors.push(ExtensionError {
                    kind: "widget".into(),
                    path: manifest_path.to_string_lossy().into_owned(),
                    message: format!("非法小组件 ID「{}」（仅限小写字母、数字和 -，长度 2~48）", parsed.id),
                });
                continue;
            }
            if parsed.name.trim().is_empty() {
                errors.push(ExtensionError {
                    kind: "widget".into(),
                    path: manifest_path.to_string_lossy().into_owned(),
                    message: "小组件 name 不能为空".into(),
                });
                continue;
            }
            if folder_name != parsed.id {
                errors.push(ExtensionError {
                    kind: "widget".into(),
                    path: dir.to_string_lossy().into_owned(),
                    message: format!("目录名「{folder_name}」与 id「{}」不一致", parsed.id),
                });
                continue;
            }
            if let Err(e) = safe_join_inside(&dir, &parsed.entry) {
                errors.push(ExtensionError {
                    kind: "widget".into(),
                    path: manifest_path.to_string_lossy().into_owned(),
                    message: format!("入口文件无效: {e}"),
                });
                continue;
            }
            let manifest = normalize_widget_manifest(parsed);
            let entry_clean = manifest.entry.trim_start_matches("./");
            let entry_url = format!(
                "http://aura-media.localhost/ext/widgets/{}/{}?v={}",
                manifest.id, entry_clean, revision
            );
            widgets.push(CustomWidgetEntry {
                id: manifest.id.clone(),
                manifest,
                entry_url,
                dir_path: dir.to_string_lossy().into_owned(),
            });
        }
    }

    ExtensionsSnapshot {
        revision,
        materials_dir: mat_dir.to_string_lossy().into_owned(),
        widgets_dir: wid_dir.to_string_lossy().into_owned(),
        spec_path: spec_path.to_string_lossy().into_owned(),
        materials,
        widgets,
        errors,
    }
}

pub fn create_sample_material(data_dir: &Path) -> Result<String, String> {
    let dir = materials_dir(data_dir).join("neon-aurora");
    fs::create_dir_all(&dir).map_err(|e| format!("创建示例材质目录失败: {e}"))?;
    let manifest = serde_json::json!({
        "schemaVersion": 1,
        "id": "neon-aurora",
        "name": "霓虹极光",
        "author": "Aura",
        "version": "1.0.0",
        "usesWallpaper": true,
        "refraction": false,
        "blurFactor": 0.85,
        "opacityFactor": 1.0,
        "saturate": 1.35,
        "glint": true,
        "inkMode": "auto",
        "light": {
            "background": "linear-gradient(145deg, rgba(255, 255, 255, 0.34), rgba(226, 240, 255, 0.18))",
            "boxShadow": "inset 0 1px 0 rgba(255, 255, 255, 0.78), inset 0 0 0 1px rgba(255, 255, 255, 0.45), inset 0 -1px 0 rgba(120, 160, 255, 0.25)"
        },
        "dark": {
            "background": "linear-gradient(145deg, rgba(16, 24, 48, 0.42), rgba(10, 14, 30, 0.30))",
            "boxShadow": "inset 0 1px 0 rgba(180, 232, 255, 0.34), inset 0 0 0 1px rgba(130, 210, 255, 0.22), inset 0 -1px 0 rgba(255, 130, 210, 0.20)"
        },
        "cssFile": "style.css"
    });
    let css = r#"[data-material="custom:neon-aurora"] .glass-finish::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  opacity: calc(0.22 + var(--veil) * 0.65);
  background-image:
    radial-gradient(ellipse 70% 52% at 6% 4%, rgba(72, 232, 255, 0.46), transparent 72%),
    radial-gradient(ellipse 68% 54% at 96% 96%, rgba(255, 108, 198, 0.42), transparent 72%),
    linear-gradient(135deg, rgba(124, 92, 255, 0.18), transparent 55%);
  pointer-events: none;
}
[data-material="custom:neon-aurora"] .glass-finish::after {
  content: "";
  position: absolute;
  inset: 0;
  padding: 1.25px;
  border-radius: inherit;
  background: linear-gradient(135deg, rgba(120, 240, 255, 0.72), rgba(255, 255, 255, 0.12) 48%, rgba(255, 128, 212, 0.66));
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  opacity: calc(0.45 + var(--veil) * 0.55);
  pointer-events: none;
}
"#;
    atomic_write(
        &dir.join("material.json"),
        serde_json::to_string_pretty(&manifest).unwrap().as_bytes(),
    )
    .map_err(|e| format!("写入 material.json 失败: {e}"))?;
    atomic_write(&dir.join("style.css"), css.as_bytes())
        .map_err(|e| format!("写入 style.css 失败: {e}"))?;
    Ok("neon-aurora".into())
}

pub fn create_sample_widget(data_dir: &Path) -> Result<String, String> {
    let dir = widgets_dir(data_dir).join("focus-timer");
    fs::create_dir_all(&dir).map_err(|e| format!("创建示例小组件目录失败: {e}"))?;
    let manifest = serde_json::json!({
        "schemaVersion": 1,
        "id": "focus-timer",
        "name": "专注计时",
        "author": "Aura",
        "version": "1.0.0",
        "entry": "index.html",
        "transparent": true,
        "defaultCols": 2,
        "defaultRows": 2,
        "minCols": 2,
        "minRows": 1,
        "maxCols": 4,
        "maxRows": 3,
        "styles": [
            {
                "id": "dial",
                "name": "番茄圆环",
                "shapeLabel": "计时",
                "defaultCols": 2,
                "defaultRows": 2,
                "supportedSizes": [
                    { "cols": 2, "rows": 2, "label": "2×2" },
                    { "cols": 3, "rows": 2, "label": "3×2" },
                    { "cols": 4, "rows": 2, "label": "4×2" }
                ]
            },
            {
                "id": "bar",
                "name": "紧凑横条",
                "shapeLabel": "横条",
                "defaultCols": 3,
                "defaultRows": 1,
                "supportedSizes": [
                    { "cols": 2, "rows": 1, "label": "2×1" },
                    { "cols": 3, "rows": 1, "label": "3×1" },
                    { "cols": 4, "rows": 1, "label": "4×1" }
                ]
            }
        ],
        "configSchema": [
            { "key": "title", "label": "标题", "type": "text", "default": "深度专注" },
            { "key": "minutes", "label": "时长（分钟）", "type": "number", "default": 25, "min": 1, "max": 120 }
        ],
        "defaultConfig": {
            "title": "深度专注",
            "minutes": 25
        }
    });

    let html = r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; user-select: none; }
    html, body {
      margin: 0; width: 100%; height: 100%; overflow: hidden;
      background: transparent;
      color: var(--aura-ink, #f8fafc);
      font-family: "Google Sans Flex", "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .root {
      width: 100%; height: 100%; padding: 14px;
      display: flex; flex-direction: column; justify-content: space-between;
      position: relative;
    }
    .root.is-bar {
      flex-direction: row; align-items: center; gap: 12px; padding: 10px 14px;
    }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title {
      font-size: 12.5px; font-weight: 650; letter-spacing: 0.01em;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      color: var(--aura-muted, rgba(255,255,255,0.72));
    }
    .center {
      flex: 1; display: flex; align-items: center; justify-content: center; position: relative; min-height: 0;
    }
    .root.is-bar .center { justify-content: flex-start; }
    .ring { width: 92px; height: 92px; transform: rotate(-90deg); }
    .ring-bg { fill: none; stroke: var(--aura-surface-tint, rgba(255,255,255,0.16)); stroke-width: 7; }
    .ring-fg {
      fill: none; stroke: var(--md-sys-color-primary, #60a5fa); stroke-width: 7;
      stroke-linecap: round; transition: stroke-dashoffset 0.35s ease;
    }
    .time {
      position: absolute; font-size: 22px; font-weight: 750; font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
    }
    .root.is-bar .ring { display: none; }
    .root.is-bar .time { position: static; font-size: 24px; }
    .actions { display: flex; gap: 6px; }
    button {
      border: 0; cursor: pointer; border-radius: 999px;
      height: 28px; padding: 0 12px; font-size: 12px; font-weight: 650;
      display: inline-flex; align-items: center; justify-content: center;
      transition: transform 0.14s ease, opacity 0.14s ease;
    }
    button:active { transform: scale(0.94); }
    .btn-primary {
      flex: 1;
      background: var(--md-sys-color-primary, #3b82f6);
      color: var(--md-sys-color-on-primary, #ffffff);
    }
    .btn-ghost {
      background: var(--aura-surface-tint, rgba(255,255,255,0.14));
      color: var(--aura-ink, #f8fafc);
    }
    .root.is-bar .btn-primary { flex: none; padding: 0 14px; }
    .bar-track {
      display: none; position: absolute; left: 14px; right: 14px; bottom: 8px;
      height: 3px; border-radius: 999px; background: var(--aura-surface-tint, rgba(255,255,255,0.16));
      overflow: hidden;
    }
    .root.is-bar .bar-track { display: block; }
    .bar-fill { height: 100%; border-radius: 999px; background: var(--md-sys-color-primary, #3b82f6); transition: width 0.35s ease; }
  </style>
</head>
<body>
  <div class="root" id="root">
    <div class="head">
      <div class="title" id="title">深度专注</div>
    </div>
    <div class="center">
      <svg class="ring" viewBox="0 0 100 100">
        <circle class="ring-bg" cx="50" cy="50" r="42" />
        <circle class="ring-fg" id="ringFg" cx="50" cy="50" r="42" stroke-dasharray="263.89" stroke-dashoffset="0" />
      </svg>
      <div class="time" id="time">25:00</div>
    </div>
    <div class="actions">
      <button type="button" class="btn-primary" id="toggle">开始</button>
      <button type="button" class="btn-ghost" id="reset">重置</button>
    </div>
    <div class="bar-track"><div class="bar-fill" id="barFill" style="width:100%"></div></div>
  </div>
  <script>
    const rootEl = document.getElementById('root');
    const titleEl = document.getElementById('title');
    const timeEl = document.getElementById('time');
    const ringFg = document.getElementById('ringFg');
    const barFill = document.getElementById('barFill');
    const toggleBtn = document.getElementById('toggle');
    const resetBtn = document.getElementById('reset');
    const CIRC = 2 * Math.PI * 42;

    let totalSecs = 25 * 60;
    let remaining = totalSecs;
    let running = false;
    let visible = true;
    let sample = false;
    let timer = null;

    function fmt(s) {
      const m = Math.floor(s / 60);
      const sec = s % 60;
      return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
    }

    function render() {
      timeEl.textContent = fmt(remaining);
      const ratio = totalSecs > 0 ? Math.max(0, Math.min(1, remaining / totalSecs)) : 0;
      ringFg.style.strokeDashoffset = String(CIRC * (1 - ratio));
      barFill.style.width = (ratio * 100).toFixed(1) + '%';
      toggleBtn.textContent = running ? '暂停' : '开始';
    }

    function syncTimer() {
      if (running && visible && !sample && !timer) {
        timer = setInterval(() => {
          remaining = Math.max(0, remaining - 1);
          if (remaining === 0) {
            running = false;
            syncTimer();
            window.AuraWidget.notify('专注计时结束');
          }
          render();
        }, 1000);
      } else if ((!running || !visible || sample) && timer) {
        clearInterval(timer);
        timer = null;
      }
    }

    toggleBtn.addEventListener('click', () => {
      if (remaining === 0) remaining = totalSecs;
      running = !running;
      syncTimer();
      render();
    });

    resetBtn.addEventListener('click', () => {
      running = false;
      remaining = totalSecs;
      syncTimer();
      render();
    });

    window.AuraWidget.onContextChange((ctx) => {
      visible = ctx.visible !== false;
      sample = !!ctx.sample;
      rootEl.classList.toggle('is-bar', ctx.style === 'bar' || ctx.rows === 1);
      const cfg = ctx.config || {};
      titleEl.textContent = cfg.title || '深度专注';
      const mins = Math.max(1, Math.min(120, Number(cfg.minutes) || 25));
      const nextTotal = Math.round(mins * 60);
      if (nextTotal !== totalSecs) {
        totalSecs = nextTotal;
        if (!running) remaining = totalSecs;
      }
      if (sample) remaining = Math.round(totalSecs * 0.72);
      syncTimer();
      render();
    });

    render();
  </script>
</body>
</html>
"#;

    atomic_write(
        &dir.join("widget.json"),
        serde_json::to_string_pretty(&manifest).unwrap().as_bytes(),
    )
    .map_err(|e| format!("写入 widget.json 失败: {e}"))?;
    atomic_write(&dir.join("index.html"), html.as_bytes())
        .map_err(|e| format!("写入 index.html 失败: {e}"))?;
    Ok("focus-timer".into())
}

pub fn inject_sdk_into_html(html: &str) -> String {
    if html.contains("aura-widget-sdk.js") {
        return html.to_string();
    }
    let tag = "<script src=\"http://aura-media.localhost/ext/sdk/aura-widget-sdk.js\"></script>";
    let lower = html.to_lowercase();
    if let Some(idx) = lower.find("<head>") {
        let pos = idx + "<head>".len();
        format!("{}\n  {}{}", &html[..pos], tag, &html[pos..])
    } else if let Some(idx) = lower.find("<head ") {
        if let Some(end) = lower[idx..].find('>') {
            let pos = idx + end + 1;
            format!("{}\n  {}{}", &html[..pos], tag, &html[pos..])
        } else {
            format!("{tag}\n{html}")
        }
    } else {
        format!("{tag}\n{html}")
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" | "cjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    }
}

pub fn serve_extension_asset(data_dir: &Path, path_part: &str) -> Option<(String, Vec<u8>)> {
    let trimmed = path_part.trim_start_matches('/');
    let rest = trimmed.strip_prefix("ext/")?;
    if rest == "sdk/aura-widget-sdk.js" {
        return Some((
            "application/javascript; charset=utf-8".into(),
            AURA_WIDGET_SDK_JS.as_bytes().to_vec(),
        ));
    }
    let mut parts = rest.splitn(3, '/');
    let category = parts.next()?;
    let id = parts.next()?;
    let rel = parts.next()?;
    if !is_valid_ext_id(id) {
        return None;
    }
    let base_dir = match category {
        "widgets" => widgets_dir(data_dir).join(id),
        "materials" => materials_dir(data_dir).join(id),
        _ => return None,
    };
    let full = safe_join_inside(&base_dir, rel).ok()?;
    let bytes = fs::read(&full).ok()?;
    let mime = mime_for_path(&full);
    if category == "widgets" && mime.starts_with("text/html") {
        let html = String::from_utf8_lossy(&bytes);
        return Some((mime.into(), inject_sdk_into_html(&html).into_bytes()));
    }
    Some((mime.into(), bytes))
}

fn next_snapshot_and_emit(app: &AppHandle, rt: &SharedRuntime) -> ExtensionsSnapshot {
    let rev = rt.extensions_rev.fetch_add(1, Ordering::SeqCst) + 1;
    let snap = scan_extensions(&rt.data_dir(), rev);
    let _ = app.emit("aura://extensions-updated", &snap);
    snap
}

#[tauri::command]
pub fn extensions_list(rt: State<'_, Arc<SharedRuntime>>) -> ExtensionsSnapshot {
    let rev = rt.extensions_rev.load(Ordering::SeqCst);
    scan_extensions(&rt.data_dir(), rev)
}

#[tauri::command]
pub fn extensions_reload(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
) -> ExtensionsSnapshot {
    next_snapshot_and_emit(&app, &rt)
}

#[tauri::command]
pub async fn extensions_import_material(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
) -> Result<Option<ExtensionsSnapshot>, String> {
    let picked = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || {
            app.dialog()
                .file()
                .set_title("选择自定义材质配置文件 (material.json)")
                .add_filter("材质配置", &["json"])
                .blocking_pick_file()
                .and_then(|fp| fp.into_path().ok())
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(json_path) = picked else {
        return Ok(None);
    };
    let raw = fs::read_to_string(&json_path).map_err(|e| format!("读取材质文件失败: {e}"))?;
    let parsed: CustomMaterialManifest =
        serde_json::from_str(&raw).map_err(|e| format!("材质 JSON 格式错误: {e}"))?;
    if !is_valid_ext_id(&parsed.id) {
        return Err(format!("非法材质 ID「{}」（仅限小写字母、数字和 -，长度 2~48）", parsed.id));
    }
    if parsed.name.trim().is_empty() {
        return Err("材质 name 不能为空".into());
    }
    let dst = materials_dir(&rt.data_dir()).join(&parsed.id);
    fs::create_dir_all(&dst).map_err(|e| format!("创建材质目录失败: {e}"))?;
    atomic_write(&dst.join("material.json"), raw.as_bytes())
        .map_err(|e| format!("写入 material.json 失败: {e}"))?;
    if let (Some(css_rel), Some(src_dir)) = (parsed.css_file.as_deref(), json_path.parent()) {
        let src_css = safe_join_inside(src_dir, css_rel)?;
        let css_dst = dst.join(css_rel);
        if let Some(parent) = css_dst.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建 CSS 目录失败: {e}"))?;
        }
        fs::copy(&src_css, &css_dst).map_err(|e| format!("复制 CSS 文件失败: {e}"))?;
    }
    Ok(Some(next_snapshot_and_emit(&app, &rt)))
}

#[tauri::command]
pub async fn extensions_import_widget(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
) -> Result<Option<ExtensionsSnapshot>, String> {
    let picked = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || {
            app.dialog()
                .file()
                .set_title("选择自定义小组件目录")
                .blocking_pick_folder()
                .and_then(|fp| fp.into_path().ok())
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(src_dir) = picked else {
        return Ok(None);
    };
    let manifest_path = src_dir.join("widget.json");
    if !manifest_path.is_file() {
        return Err("所选目录缺少 widget.json".into());
    }
    let raw = fs::read_to_string(&manifest_path).map_err(|e| format!("读取 widget.json 失败: {e}"))?;
    let parsed: CustomWidgetManifest =
        serde_json::from_str(&raw).map_err(|e| format!("widget.json 格式错误: {e}"))?;
    if !is_valid_ext_id(&parsed.id) {
        return Err(format!("非法小组件 ID「{}」（仅限小写字母、数字和 -，长度 2~48）", parsed.id));
    }
    if parsed.name.trim().is_empty() {
        return Err("小组件 name 不能为空".into());
    }
    safe_join_inside(&src_dir, &parsed.entry)?;
    let dst = widgets_dir(&rt.data_dir()).join(&parsed.id);
    if dst.exists() {
        let same = fs::canonicalize(&src_dir)
            .ok()
            .zip(fs::canonicalize(&dst).ok())
            .map(|(a, b)| a == b)
            .unwrap_or(false);
        if !same {
            let _ = fs::remove_dir_all(&dst);
        }
    }
    copy_dir_filtered(&src_dir, &dst, MAX_COPY_BYTES)?;
    Ok(Some(next_snapshot_and_emit(&app, &rt)))
}

#[tauri::command]
pub fn extensions_delete(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    kind: String,
    id: String,
) -> Result<ExtensionsSnapshot, String> {
    if !is_valid_ext_id(&id) {
        return Err("非法扩展 ID".into());
    }
    let base = match kind.as_str() {
        "material" => materials_dir(&rt.data_dir()),
        "widget" => widgets_dir(&rt.data_dir()),
        _ => return Err("未知扩展类型".into()),
    };
    let target = base.join(&id);
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| format!("删除失败: {e}"))?;
    }
    Ok(next_snapshot_and_emit(&app, &rt))
}

#[tauri::command]
pub fn extensions_create_sample(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    kind: String,
) -> Result<ExtensionsSnapshot, String> {
    match kind.as_str() {
        "material" => {
            create_sample_material(&rt.data_dir())?;
        }
        "widget" => {
            create_sample_widget(&rt.data_dir())?;
        }
        _ => return Err("未知扩展类型".into()),
    }
    Ok(next_snapshot_and_emit(&app, &rt))
}

#[tauri::command]
pub fn extensions_open_dir(
    rt: State<'_, Arc<SharedRuntime>>,
    kind: String,
    id: Option<String>,
) -> Result<(), String> {
    let base = match kind.as_str() {
        "material" => materials_dir(&rt.data_dir()),
        "widget" => widgets_dir(&rt.data_dir()),
        _ => extensions_root(&rt.data_dir()),
    };
    let target = if let Some(ext_id) = id.filter(|s| !s.trim().is_empty()) {
        if !is_valid_ext_id(&ext_id) {
            return Err("非法扩展 ID".into());
        }
        base.join(ext_id)
    } else {
        base
    };
    let _ = fs::create_dir_all(&target);
    crate::win32::open_path(&target.to_string_lossy())
}

#[tauri::command]
pub fn extensions_open_spec(rt: State<'_, Arc<SharedRuntime>>) -> Result<(), String> {
    let path = ensure_spec_file(&rt.data_dir())?;
    crate::win32::open_path(&path.to_string_lossy())
}

#[tauri::command]
pub fn extensions_get_spec(rt: State<'_, Arc<SharedRuntime>>) -> ExtensionSpecInfo {
    let data_dir = rt.data_dir();
    let spec_path = ensure_spec_file(&data_dir).unwrap_or_else(|_| spec_file_path(&data_dir));
    ExtensionSpecInfo {
        markdown: CUSTOM_EXTENSIONS_SPEC.to_string(),
        spec_path: spec_path.to_string_lossy().into_owned(),
        materials_dir: materials_dir(&data_dir).to_string_lossy().into_owned(),
        widgets_dir: widgets_dir(&data_dir).to_string_lossy().into_owned(),
    }
}

#[tauri::command]
pub fn extensions_open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("仅允许打开 http:// 或 https:// 链接".into());
    }
    crate::win32::open_path(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("aura-ext-{label}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ext_id_validation() {
        assert!(is_valid_ext_id("neon-aurora"));
        assert!(is_valid_ext_id("a1"));
        assert!(!is_valid_ext_id("a"));
        assert!(!is_valid_ext_id("BadCase"));
        assert!(!is_valid_ext_id("-lead-dash"));
        assert!(!is_valid_ext_id("../escape"));
        assert!(!is_valid_ext_id("a/b"));
    }

    #[test]
    fn safe_join_blocks_traversal() {
        let root = temp_dir("safejoin");
        let ok_file = root.join("index.html");
        fs::write(&ok_file, b"ok").unwrap();
        assert!(safe_join_inside(&root, "index.html").is_ok());
        assert!(safe_join_inside(&root, "../secret.txt").is_err());
        assert!(safe_join_inside(&root, "/etc/passwd").is_err());
        assert!(safe_join_inside(&root, r"sub\file.js").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sample_extensions_and_errors_scan() {
        let root = temp_dir("scan");
        let mat_id = create_sample_material(&root).unwrap();
        let wid_id = create_sample_widget(&root).unwrap();
        assert_eq!(mat_id, "neon-aurora");
        assert_eq!(wid_id, "focus-timer");

        // Add malformed widget directory
        let bad_dir = widgets_dir(&root).join("bad-widget");
        fs::create_dir_all(&bad_dir).unwrap();
        fs::write(bad_dir.join("widget.json"), b"{invalid json").unwrap();

        let snap = scan_extensions(&root, 7);
        assert_eq!(snap.revision, 7);
        assert_eq!(snap.materials.len(), 1);
        assert_eq!(snap.materials[0].full_id, "custom:neon-aurora");
        assert!(snap.materials[0].css_content.as_deref().unwrap_or("").contains("neon-aurora"));
        assert_eq!(snap.widgets.len(), 1);
        assert_eq!(snap.widgets[0].id, "focus-timer");
        assert!(snap.widgets[0].entry_url.contains("/ext/widgets/focus-timer/index.html?v=7"));
        assert_eq!(snap.errors.len(), 1);
        assert!(Path::new(&snap.spec_path).is_file());

        let (mime, body) = serve_extension_asset(&root, "/ext/widgets/focus-timer/index.html").unwrap();
        assert!(mime.starts_with("text/html"));
        let html = String::from_utf8(body).unwrap();
        assert!(html.contains("aura-widget-sdk.js"));

        let (sdk_mime, sdk_body) = serve_extension_asset(&root, "/ext/sdk/aura-widget-sdk.js").unwrap();
        assert!(sdk_mime.starts_with("application/javascript"));
        assert!(String::from_utf8(sdk_body).unwrap().contains("window.AuraWidget"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn html_sdk_injection_is_idempotent() {
        let src = "<!doctype html><html><head><title>x</title></head><body></body></html>";
        let once = inject_sdk_into_html(src);
        assert!(once.contains("aura-widget-sdk.js"));
        let twice = inject_sdk_into_html(&once);
        assert_eq!(once, twice);
    }
}
