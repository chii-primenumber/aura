#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent;
mod google;
mod library;
mod app_icon;
mod extensions;
mod file_drop;
mod mail;
mod mcp;
mod notify;
mod inbox;
mod system_notifications;
mod occlusion;
mod planner;
mod storage;
mod widgets;
mod win32;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use tauri::http::Response;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, DragDropEvent, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FolderItem {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) target_path: String,
    #[serde(default)]
    pub(crate) icon_url: String,
    pub(crate) kind: String,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub(crate) launch_count: u32,
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub(crate) last_launched_at: u64,
    #[serde(default, skip_serializing_if = "is_false")]
    pub(crate) pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopIcon {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) monitor: Option<String>,
    pub(crate) id: String,
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) item: FolderItem,
}

fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FolderWidget {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) monitor: Option<String>,
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) cols: i32,
    pub(crate) rows: i32,
    pub(crate) items: Vec<FolderItem>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub(crate) show_item_labels: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sort_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub(crate) struct AppSettings {
    pub(crate) expand_mode: String,
    pub(crate) glass_theme: String,
    #[serde(deserialize_with = "read_material")]
    pub(crate) material: String,
    pub(crate) refraction: u8,
    pub(crate) card_radius: i32,
    pub(crate) glass_opacity: f64,
    pub(crate) blur_amount: i32,
    pub(crate) icon_size: i32,
    pub(crate) show_folder_title: bool,
    pub(crate) show_expanded_labels: bool,
    pub(crate) snap_to_grid: bool,
    pub(crate) launch_at_login: bool,
    pub(crate) pin_to_desktop: bool,
    #[serde(deserialize_with = "read_week_starts_on")]
    pub(crate) week_starts_on: String,
    pub(crate) monitor: Option<String>,
    pub(crate) onboarding_completed: bool,
}

fn read_material<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let id = String::deserialize(d)?;
    Ok(if id == "fluted" { "google".into() } else { id })
}

fn read_week_starts_on<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let v = String::deserialize(d)?;
    Ok(if v == "sunday" { "sunday".into() } else { "monday".into() })
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            expand_mode: "hyperos".into(),
            glass_theme: "auto".into(),
            material: "liquid".into(),
            refraction: 35,
            card_radius: 24,
            glass_opacity: 0.34,
            blur_amount: 24,
            icon_size: 56,
            show_folder_title: true,
            show_expanded_labels: true,
            snap_to_grid: true,
            launch_at_login: false,
            pin_to_desktop: true,
            week_starts_on: "monday".into(),
            monitor: None,
            onboarding_completed: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopWidget {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) monitor: Option<String>,
    pub(crate) id: String,
    pub(crate) kind: String,
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) cols: i32,
    pub(crate) rows: i32,
    #[serde(default)]
    pub(crate) config: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppStateData {
    pub(crate) folders: Vec<FolderWidget>,
    #[serde(default)]
    pub(crate) widgets: Vec<DesktopWidget>,
    #[serde(default)]
    pub(crate) icons: Vec<DesktopIcon>,
    pub(crate) settings: AppSettings,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rect {
    animation_id: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WallpaperInfo {
    pub(crate) url: Option<String>,
    pub(crate) fit: String,
    pub(crate) screen_width: f64,
    pub(crate) screen_height: f64,
    pub(crate) work_area_x: f64,
    pub(crate) work_area_y: f64,
    pub(crate) work_area_width: f64,
    pub(crate) work_area_height: f64,
    pub(crate) is_dark: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopEntry {
    pub(crate) name: String,
    pub(crate) target_path: String,
    pub(crate) icon_url: String,
    pub(crate) kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchResult {
    ok: bool,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrayActionPayload {
    action: String,
    payload: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileDropPayload {
    phase: &'static str,
    paths: Vec<String>,
    x: f64,
    y: f64,
}

pub(crate) struct SharedRuntime {
    data_dir: std::sync::RwLock<PathBuf>,
    pub(crate) desktop: Mutex<PathBuf>,
    startup: Mutex<Option<TrayActionPayload>>,
    ready: AtomicBool,
    pub(crate) state_loaded: AtomicBool,
    pub(crate) app_state: Mutex<AppStateData>,
    wallpaper_path: Mutex<Option<String>>,
    monitor_paths: Mutex<std::collections::HashMap<String, String>>,
    hit_rects: Mutex<Vec<Rect>>,
    region_ready: AtomicBool,
    modal_active: AtomicBool,
    inline_edit_active: AtomicBool,
    drag_active: AtomicBool,
    did_hide_icons: AtomicBool,
    prev_foreground: AtomicIsize,
    work_origin_phys: Mutex<(i32, i32)>,
    dynamic_palette: Mutex<app_icon::DynamicIconPalette>,
    applied_icon_hash: Mutex<String>,
    current_ico_path: Mutex<Option<PathBuf>>,
    icon_sync_rev: std::sync::atomic::AtomicU64,
    tray_menu_active: AtomicBool,
    tray_menu_seq: std::sync::atomic::AtomicU64,
    tray_menu_from_tray: AtomicBool,
    extensions_rev: std::sync::atomic::AtomicU64,
}

impl SharedRuntime {
    pub(crate) fn data_dir(&self) -> PathBuf {
        self.data_dir.read().unwrap().clone()
    }
    pub(crate) fn icon_cache_dir(&self) -> PathBuf {
        self.data_dir().join("icons")
    }
    pub(crate) fn state_file(&self) -> PathBuf {
        self.data_dir().join("state.json")
    }
}

fn hash_path_key(target: &str) -> String {
    let mut sig = String::new();
    if let Ok(meta) = fs::metadata(target) {
        let size = meta.len();
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);
        sig = format!("{}:{}", mtime, size);
    }
    let mut hasher = Sha1::new();
    hasher.update(format!("v2|{}|{}", target.to_lowercase(), sig).as_bytes());
    hex::encode(hasher.finalize())
}

fn classify_path(p: &Path) -> String {
    if p.is_dir() {
        return "folder".into();
    }
    classify_extension(p)
}

fn classify_extension(p: &Path) -> String {
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    match ext.as_str() {
        "url" => "url".into(),
        "lnk" | "exe" | "bat" | "cmd" | "appref-ms" => "app".into(),
        _ => "file".into(),
    }
}

fn clean_display_name(p: &Path) -> String {
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if matches!(ext.as_str(), "lnk" | "url" | "exe" | "appref-ms") && name.len() > ext.len() + 1 {
        return name[..name.len() - ext.len() - 1].to_string();
    }
    if name.is_empty() {
        p.to_string_lossy().to_string()
    } else {
        name
    }
}

fn ensure_icon_url(icon_cache_dir: &Path, target_path: &str) -> String {
    let key = hash_path_key(target_path);
    let out_png = icon_cache_dir.join(format!("{}.png", key));
    if out_png.exists() && fs::metadata(&out_png).map(|m| m.len() > 0).unwrap_or(false) {
        return format!("http://aura-media.localhost/icon/{}.png", key);
    }
    let temp = icon_cache_dir.join(format!("{}.tmp", Uuid::new_v4()));
    if win32::extract_icon_png(target_path, &temp, 256) && fs::rename(&temp, &out_png).is_ok() {
        format!("http://aura-media.localhost/icon/{}.png", key)
    } else {
        let _ = fs::remove_file(temp);
        String::new()
    }
}

pub(crate) fn build_items_from_paths(icon_cache_dir: &Path, paths: &[String]) -> Vec<FolderItem> {
    paths
        .iter()
        .filter(|p| !p.is_empty() && Path::new(p).exists())
        .map(|p| {
            let path_obj = Path::new(p);
            FolderItem {
                id: Uuid::new_v4().to_string(),
                name: clean_display_name(path_obj),
                target_path: p.clone(),
                icon_url: ensure_icon_url(icon_cache_dir, p),
                kind: classify_path(path_obj),
                launch_count: 0,
                last_launched_at: 0,
                pinned: false,
            }
        })
        .collect()
}

pub(crate) fn scan_desktop_entries(icon_cache_dir: &Path, desktop: &Path) -> Vec<DesktopEntry> {
    let mut dirs = vec![desktop.to_owned()];
    let pub_dir =
        PathBuf::from(std::env::var("PUBLIC").unwrap_or_else(|_| r"C:\Users\Public".into()))
            .join("Desktop");
    if pub_dir.exists()
        && !dirs.iter().any(|d| {
            d.to_string_lossy()
                .eq_ignore_ascii_case(&pub_dir.to_string_lossy())
        })
    {
        dirs.push(pub_dir);
    }

    let mut seen = HashSet::new();
    let mut paths = Vec::new();
    for d in dirs {
        if let Ok(rd) = fs::read_dir(&d) {
            for entry in rd.flatten() {
                let p = entry.path();
                let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if fname.eq_ignore_ascii_case("desktop.ini") || fname.starts_with('.') {
                    continue;
                }
                let disp = p.to_string_lossy().to_lowercase();
                if seen.insert(disp) {
                    paths.push(p);
                }
            }
        }
    }

    let kind_rank = |k: &str| match k {
        "app" => 0,
        "url" => 1,
        "folder" => 2,
        _ => 3,
    };

    paths.sort_by(|a, b| {
        let ka = kind_rank(&classify_path(a));
        let kb = kind_rank(&classify_path(b));
        ka.cmp(&kb).then_with(|| {
            clean_display_name(a)
                .to_lowercase()
                .cmp(&clean_display_name(b).to_lowercase())
        })
    });

    paths
        .into_iter()
        .map(|p| {
            let s = p.to_string_lossy().to_string();
            DesktopEntry {
                name: clean_display_name(&p),
                icon_url: ensure_icon_url(icon_cache_dir, &s),
                kind: classify_path(&p),
                target_path: s,
            }
        })
        .collect()
}

fn read_state(path: &Path) -> Result<Option<AppStateData>, String> {
    let bytes = match fs::read(path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    match serde_json::from_slice(&bytes) {
        Ok(data) => Ok(Some(data)),
        Err(_) => {
            let copy = path.with_extension(format!("invalid-{}.json", Uuid::new_v4()));
            fs::copy(path, copy).map_err(|e| e.to_string())?;
            Ok(None)
        }
    }
}

fn load_or_init_state(
    state_file: &Path,
    icon_cache_dir: &Path,
    desktop: &Path,
    work_width: f64,
    work_height: f64,
) -> Result<AppStateData, String> {
    let primary = read_state(state_file)?;
    let restored = primary.is_none();
    let state = if restored {
        read_state(&state_file.with_extension("bak"))?
    } else {
        primary
    };
    if let Some(mut data) = state {
        for item in data.folders.iter_mut().flat_map(|f| &mut f.items) {
            let url = ensure_icon_url(icon_cache_dir, &item.target_path);
            if !url.is_empty() {
                item.icon_url = url;
            }
        }
        // Also refresh cached icons for items referenced inside file-cabinet widgets.
        for widget in &mut data.widgets {
            if widget.kind == "file-cabinet" {
                if let Some(items) = widget
                    .config
                    .as_mut()
                    .and_then(|c| c.get_mut("items"))
                    .and_then(|v| v.as_array_mut())
                {
                    for entry in items {
                        if let Some(tp) = entry.get("targetPath").and_then(|v| v.as_str()).map(String::from) {
                            let url = ensure_icon_url(icon_cache_dir, &tp);
                            if !url.is_empty() {
                                if let Some(obj) = entry.as_object_mut() {
                                    obj.insert("iconUrl".into(), serde_json::Value::String(url));
                                }
                            }
                        }
                    }
                }
            }
        }
        // Refresh cached icons for standalone desktop icons too.
        for icon in &mut data.icons {
            let url = ensure_icon_url(icon_cache_dir, &icon.item.target_path);
            if !url.is_empty() {
                icon.item.icon_url = url;
            }
        }
        if restored {
            save_state_file(state_file, &data)?;
        }
        return Ok(data);
    }
    let entries = scan_desktop_entries(icon_cache_dir, desktop);
    let to_item = |e: &DesktopEntry| FolderItem {
        id: Uuid::new_v4().to_string(),
        name: e.name.clone(),
        target_path: e.target_path.clone(),
        icon_url: e.icon_url.clone(),
        kind: e.kind.clone(),
        launch_count: 0,
        last_launched_at: 0,
        pinned: false,
    };

    let large_items: Vec<FolderItem> = entries.iter().take(9).map(to_item).collect();
    let mut small_items: Vec<FolderItem> = entries.iter().skip(9).take(8).map(to_item).collect();
    if small_items.is_empty() {
        small_items = large_items
            .iter()
            .take(4)
            .map(|i| FolderItem {
                id: Uuid::new_v4().to_string(),
                ..i.clone()
            })
            .collect();
    }

    let start_x = (work_width - 360.0).max(40.0).round();
    let start_y = (work_height * 0.22).max(40.0).round();

    let state = AppStateData {
        folders: vec![
            FolderWidget {
                monitor: None,
                id: Uuid::new_v4().to_string(),
                title: "常用应用".into(),
                x: start_x,
                y: start_y,
                cols: 2,
                rows: 2,
                items: large_items,
                show_item_labels: false,
                sort_mode: None,
            },
            FolderWidget {
                monitor: None,
                id: Uuid::new_v4().to_string(),
                title: "快捷收纳".into(),
                x: start_x,
                y: start_y + 230.0,
                cols: 1,
                rows: 1,
                items: small_items,
                show_item_labels: false,
                sort_mode: None,
            },
        ],
        widgets: Vec::new(),
        icons: Vec::new(),
        settings: AppSettings {
            onboarding_completed: false,
            ..AppSettings::default()
        },
    };
    save_state_file(state_file, &state)?;
    Ok(state)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut file = fs::File::create_new(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

pub(crate) fn save_state_file(path: &Path, data: &AppStateData) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?;
    if let Ok(old) = fs::read(path) {
        if old == json {
            return Ok(());
        }
        if serde_json::from_slice::<AppStateData>(&old).is_ok() {
            atomic_write(&path.with_extension("bak"), &old).map_err(|e| e.to_string())?;
        }
    }
    atomic_write(path, &json).map_err(|e| e.to_string())
}

// Desktop coordinates crossing the IPC boundary are physical pixels relative
// to the union of work areas. Each monitor has its own logical coordinate space.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DisplayArea {
    id: String,
    primary: bool,
    left: i32,
    top: i32,
    scale: f64,
    wallpaper: WallpaperInfo,
}

fn desktop_bounds(app: &AppHandle) -> (i32, i32, u32, u32) {
    let monitors = app.available_monitors().unwrap_or_default();
    let areas: Vec<_> = monitors.iter().map(|m| m.work_area()).collect();
    let x = areas.iter().map(|a| a.position.x).min().unwrap_or(0);
    let y = areas.iter().map(|a| a.position.y).min().unwrap_or(0);
    let right = areas.iter().map(|a| a.position.x + a.size.width as i32).max().unwrap_or(1280);
    let bottom = areas.iter().map(|a| a.position.y + a.size.height as i32).max().unwrap_or(720);
    (x, y, (right - x) as u32, (bottom - y) as u32)
}

#[tauri::command]
fn desktop_displays(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) -> Result<Vec<DisplayArea>, String> {
    let (x, y, _, _) = desktop_bounds(&app);
    let primary = app.primary_monitor().ok().flatten().map(|m| *m.position());
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let mut paths = std::collections::HashMap::new();
    let mut displays = Vec::new();
    let mut screens = Vec::new();
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    for (index, mon) in monitors.iter().enumerate() {
        let id = mon.name().cloned().unwrap_or_else(|| format!("Display-{}", index));
        let pos = mon.position();
        let size = mon.size();
        let work = mon.work_area();
        let scale = mon.scale_factor();
        let (path, fit) = win32::get_monitor_wallpaper(pos.x, pos.y, size.width as i32, size.height as i32);
        let url = path.map(|path| {
            let key = format!("screen-{}", index);
            paths.insert(key.clone(), path);
            format!("http://aura-media.localhost/wallpaper/{}?v={}", key, ts)
        });
        screens.push((id.clone(), windows::Win32::Foundation::RECT {
            left: work.position.x, top: work.position.y,
            right: work.position.x + work.size.width as i32,
            bottom: work.position.y + work.size.height as i32,
        }));
        displays.push(DisplayArea {
            id, primary: primary == Some(*pos),
            left: work.position.x - x, top: work.position.y - y, scale,
            wallpaper: WallpaperInfo {
                url, fit, is_dark: win32::dark_apps(),
                screen_width: size.width as f64 / scale, screen_height: size.height as f64 / scale,
                work_area_x: (work.position.x - pos.x) as f64 / scale,
                work_area_y: (work.position.y - pos.y) as f64 / scale,
                work_area_width: work.size.width as f64 / scale,
                work_area_height: work.size.height as f64 / scale,
            },
        });
    }
    if displays.is_empty() { return Err("未检测到显示器".into()); }
    occlusion::update(screens, x, y);
    *rt.monitor_paths.lock().unwrap() = paths;
    Ok(displays)
}

pub(crate) fn compute_wallpaper_info(app: &AppHandle, rt: &SharedRuntime) -> WallpaperInfo {
    let monitor = rt.app_state.lock().unwrap().settings.monitor.clone();
    let (sw, sh, wx, wy, ww, wh, scale, mon_x, mon_y, mon_w, mon_h) =
        get_metrics(app, monitor.as_deref());
    let (wp_path, fit) = win32::get_monitor_wallpaper(mon_x, mon_y, mon_w, mon_h);
    *rt.wallpaper_path.lock().unwrap() = wp_path.clone();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    WallpaperInfo {
        url: wp_path.map(|_| format!("http://aura-media.localhost/wallpaper/current?v={}", ts)),
        fit,
        screen_width: sw,
        screen_height: sh,
        work_area_x: wx - mon_x as f64 / scale,
        work_area_y: wy - mon_y as f64 / scale,
        work_area_width: ww,
        work_area_height: wh,
        is_dark: win32::dark_apps(),
    }
}

pub(crate) fn get_metrics(
    app: &AppHandle,
    name: Option<&str>,
) -> (f64, f64, f64, f64, f64, f64, f64, i32, i32, i32, i32) {
    let selected = name.and_then(|n| {
        app.available_monitors()
            .ok()?
            .into_iter()
            .find(|m| m.name().map(String::as_str) == Some(n))
    });
    if let Some(mon) = selected.or_else(|| app.primary_monitor().ok().flatten()) {
        let scale = mon.scale_factor();
        let pos = mon.position();
        let size = mon.size();
        let wa = mon.work_area();
        return (
            size.width as f64 / scale,
            size.height as f64 / scale,
            wa.position.x as f64 / scale,
            wa.position.y as f64 / scale,
            wa.size.width as f64 / scale,
            wa.size.height as f64 / scale,
            scale,
            pos.x,
            pos.y,
            size.width as i32,
            size.height as i32,
        );
    }
    (1920.0, 1080.0, 0.0, 0.0, 1920.0, 1040.0, 1.0, 0, 0, 1920, 1080)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrayWorkArea {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrayMenuOpenPayload {
    id: u64,
    anchor_x: f64,
    anchor_y: f64,
    monitor_width: f64,
    monitor_height: f64,
    work_area: TrayWorkArea,
    expand_mode: String,
    material: String,
    desktop_icons_hidden: bool,
    pin_to_desktop: bool,
    wallpaper_seed: String,
    is_dark: bool,
    icon_palette: app_icon::DynamicIconPalette,
}

pub(crate) fn apply_current_window_icon(app: &AppHandle, win: &tauri::WebviewWindow) {
    let rt = app.state::<Arc<SharedRuntime>>();
    let palette = rt.dynamic_palette.lock().unwrap().clone();
    let _ = win.set_icon(app_icon::render_tauri_image(64, &palette));
}

fn ensure_current_ico(rt: &SharedRuntime) -> Option<PathBuf> {
    if let Some(p) = rt.current_ico_path.lock().unwrap().clone() {
        if p.is_file() {
            return Some(p);
        }
    }
    let palette = rt.dynamic_palette.lock().unwrap().clone();
    let data_dir = rt.data_dir();
    let ico = app_icon::write_dynamic_ico(&data_dir, &palette).ok()?;
    *rt.current_ico_path.lock().unwrap() = Some(ico.clone());
    Some(ico)
}

#[tauri::command]
fn sync_dynamic_app_icon(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    palette: app_icon::DynamicIconPalette,
) {
    *rt.dynamic_palette.lock().unwrap() = palette.clone();
    let hash = palette.palette_hash();
    {
        let mut applied = rt.applied_icon_hash.lock().unwrap();
        if *applied == hash {
            return;
        }
        *applied = hash;
    }

    if let Some(tray) = app.tray_by_id("aura-tray") {
        let _ = tray.set_icon(Some(app_icon::render_tauri_image(64, &palette)));
    }
    for label in ["main", "overlay", "mail"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.set_icon(app_icon::render_tauri_image(64, &palette));
        }
    }

    let rev = rt.icon_sync_rev.fetch_add(1, Ordering::SeqCst) + 1;
    let shared = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        if shared.icon_sync_rev.load(Ordering::SeqCst) != rev {
            return;
        }
        let data_dir = shared.data_dir();
        let desktop = shared.desktop.lock().unwrap().clone();
        app_icon::save_cached_palette(&data_dir, &palette);
        if let Ok(ico_path) = app_icon::write_dynamic_ico(&data_dir, &palette) {
            if shared.icon_sync_rev.load(Ordering::SeqCst) != rev {
                return;
            }
            *shared.current_ico_path.lock().unwrap() = Some(ico_path.clone());
            let _ = win32::sync_aura_shortcut_icons(&desktop, &ico_path);
            win32::sync_legacy_context_menu_icon(&ico_path);
        }
    });
}

#[tauri::command]
fn get_desktop_shortcut_exists(rt: State<'_, Arc<SharedRuntime>>) -> bool {
    let desktop = rt.desktop.lock().unwrap().clone();
    win32::has_desktop_shortcut(&desktop)
}

#[tauri::command]
fn set_desktop_shortcut(
    rt: State<'_, Arc<SharedRuntime>>,
    enabled: bool,
) -> Result<bool, String> {
    let desktop = rt.desktop.lock().unwrap().clone();
    let ico = if enabled {
        ensure_current_ico(&rt)
    } else {
        None
    };
    if win32::set_desktop_shortcut(&desktop, enabled, ico.as_deref()) {
        Ok(enabled)
    } else {
        Err("无法更新桌面快捷方式".into())
    }
}

fn open_tray_menu(app: &AppHandle, rt: &Arc<SharedRuntime>, cx: i32, cy: i32) {
    let monitors = app.available_monitors().unwrap_or_default();
    let hit = monitors
        .into_iter()
        .find(|m| {
            let p = m.position();
            let s = m.size();
            cx >= p.x
                && cx < p.x + s.width as i32
                && cy >= p.y
                && cy < p.y + s.height as i32
        })
        .or_else(|| app.primary_monitor().ok().flatten());

    let (mon_x, mon_y, mon_w, mon_h, wx, wy, ww, wh, scale) = if let Some(mon) = hit {
        let p = mon.position();
        let s = mon.size();
        let w = mon.work_area();
        (
            p.x,
            p.y,
            s.width,
            s.height,
            w.position.x,
            w.position.y,
            w.size.width,
            w.size.height,
            mon.scale_factor(),
        )
    } else {
        (0, 0, 1920, 1080, 0, 0, 1920, 1040, 1.0)
    };

    let (expand_mode, material, pin_to_desktop) = {
        let st = rt.app_state.lock().unwrap();
        (
            st.settings.expand_mode.clone(),
            st.settings.material.clone(),
            st.settings.pin_to_desktop,
        )
    };
    let icon_palette = rt.dynamic_palette.lock().unwrap().clone();
    let desktop_icons_hidden = !win32::get_desktop_icons_visible();
    let seq = rt.tray_menu_seq.fetch_add(1, Ordering::SeqCst) + 1;

    let was_regular_modal = rt.modal_active.load(Ordering::SeqCst)
        && !rt.tray_menu_active.load(Ordering::SeqCst);
    if was_regular_modal {
        let _ = app.emit_to(
            "main",
            "aura://overlay-action",
            serde_json::json!({ "type": "close-all" }),
        );
    }

    let fg = win32::get_foreground_hwnd();
    if fg != 0 && win32::hwnd_pid(fg) != std::process::id() && !win32::is_tray_shell_hwnd(fg) {
        rt.prev_foreground.store(fg, Ordering::SeqCst);
    } else if fg == 0 || win32::is_tray_shell_hwnd(fg) {
        rt.prev_foreground.store(0, Ordering::SeqCst);
    }

    rt.tray_menu_active.store(true, Ordering::SeqCst);
    rt.tray_menu_from_tray.store(true, Ordering::SeqCst);
    rt.modal_active.store(true, Ordering::SeqCst);

    if let Some(ov) = app.get_webview_window("overlay") {
        sync_window_bounds(
            &ov,
            PhysicalPosition::new(mon_x, mon_y),
            PhysicalSize::new(mon_w, mon_h),
        );
        webview_memory_target(&ov, true);
        let _ = ov.show();
        let _ = ov.set_ignore_cursor_events(false);
        let _ = ov.set_focusable(true);
        if let Ok(hwnd) = ov.hwnd() {
            win32::bring_topmost(hwnd.0 as isize);
        }
        let _ = ov.set_focus();
    }

    let payload = TrayMenuOpenPayload {
        id: seq,
        anchor_x: (cx - mon_x) as f64 / scale,
        anchor_y: (cy - mon_y) as f64 / scale,
        monitor_width: mon_w as f64 / scale,
        monitor_height: mon_h as f64 / scale,
        work_area: TrayWorkArea {
            x: (wx - mon_x) as f64 / scale,
            y: (wy - mon_y) as f64 / scale,
            width: ww as f64 / scale,
            height: wh as f64 / scale,
        },
        expand_mode,
        material,
        desktop_icons_hidden,
        pin_to_desktop,
        wallpaper_seed: icon_palette.seed.clone(),
        is_dark: icon_palette.is_dark,
        icon_palette,
    };
    let _ = app.emit_to("overlay", "aura://tray-menu-open", payload);
}

#[tauri::command]
fn tray_menu_command(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    command: String,
    payload: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    match command.as_str() {
        "new-large"
        | "new-small"
        | "new-desktop-icon"
        | "new-file-cabinet"
        | "open-widget-gallery"
        | "new-weather-clock" | "new-calendar" | "new-todo" | "new-memo" | "open-guide"
        | "new-control-center"
        | "new-mail"
        | "open-inbox" | "open-files" | "open-search" | "open-layouts" | "new-desktop-files"
        | "open-settings" => {
            emit_tray_action(&app, &command, None);
            Ok(serde_json::Value::Null)
        }
        "set-expand-mode" => {
            emit_tray_action(&app, "set-expand-mode", payload);
            Ok(serde_json::Value::Null)
        }
        "toggle-desktop-icons" => {
            let visible = win32::get_desktop_icons_visible();
            let next = !visible;
            if win32::set_desktop_icons_visible(next) {
                rt.did_hide_icons.store(!next, Ordering::SeqCst);
            }
            Ok(serde_json::json!({ "desktopIconsHidden": !win32::get_desktop_icons_visible() }))
        }
        "refresh-wp" => {
            refresh_display(&app, &rt);
            Ok(serde_json::Value::Null)
        }
        "quit" => {
            if rt.ready.load(Ordering::SeqCst) {
                let _ = app.emit("aura://quit", ());
                let exit_app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(1200));
                    exit_app.exit(0);
                });
            } else {
                app.exit(0);
            }
            Ok(serde_json::Value::Null)
        }
        _ => Ok(serde_json::Value::Null),
    }
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
async fn get_state(rt: State<'_, Arc<SharedRuntime>>) -> Result<AppStateData, String> {
    let shared = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..1000 {
            if shared.state_loaded.load(Ordering::SeqCst) {
                return Ok(shared.app_state.lock().unwrap().clone());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        Err("状态初始化超时".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn mutate_app_state<F, R>(
    app: &AppHandle,
    rt: &SharedRuntime,
    f: F,
) -> Result<R, String>
where
    F: FnOnce(&mut AppStateData) -> Result<R, String>,
{
    if !rt.state_loaded.load(Ordering::SeqCst) {
        return Err("应用尚未初始化完成".into());
    }
    let (next, out, pin_changed, pin, monitor_changed) = {
        let mut current = rt.app_state.lock().map_err(|_| "状态锁失败")?;
        let mut next = current.clone();
        let out = f(&mut next)?;
        let prev = &current.settings;
        let monitor_changed = prev.monitor != next.settings.monitor;
        let pin_changed = prev.pin_to_desktop != next.settings.pin_to_desktop;
        let pin = next.settings.pin_to_desktop;
        let login_changed = prev.launch_at_login != next.settings.launch_at_login;
        if login_changed && !win32::set_launch_at_login(next.settings.launch_at_login) {
            return Err("无法更新开机启动项".into());
        }
        if let Err(err) = save_state_file(&rt.state_file(), &next) {
            if login_changed {
                win32::set_launch_at_login(prev.launch_at_login);
            }
            return Err(err);
        }
        *current = next.clone();
        (next, out, pin_changed, pin, monitor_changed)
    };
    if pin_changed {
        if let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) {
            win32::set_pinned(hwnd.0 as isize, pin, false);
        }
    }
    if monitor_changed {
        refresh_display(app, rt);
    }
    let _ = app.emit("aura://state-updated", &next);
    Ok(out)
}

#[tauri::command]
fn save_state(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    state: AppStateData,
) -> Result<(), String> {
    if !rt.state_loaded.load(Ordering::SeqCst) {
        return Err("应用尚未初始化完成".into());
    }
    let mut current = rt.app_state.lock().unwrap();
    let prev = &current.settings;
    let monitor_changed = prev.monitor != state.settings.monitor;
    let pin_changed = prev.pin_to_desktop != state.settings.pin_to_desktop;
    let pin = state.settings.pin_to_desktop;
    let login_changed = prev.launch_at_login != state.settings.launch_at_login;
    if login_changed && !win32::set_launch_at_login(state.settings.launch_at_login) {
        return Err("无法更新开机启动项".into());
    }
    if let Err(err) = save_state_file(&rt.state_file(), &state) {
        if login_changed {
            win32::set_launch_at_login(prev.launch_at_login);
        }
        return Err(err);
    }
    *current = state;
    drop(current);
    if pin_changed {
        if let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) {
            // Desktop layer Z-order is strictly controlled by pin_to_desktop, never raised by overlay modals.
            win32::set_pinned(hwnd.0 as isize, pin, false);
        }
    }
    if monitor_changed {
        refresh_display(&app, &rt);
    }
    Ok(())
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<String> {
    app.available_monitors()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| m.name().cloned())
        .collect()
}

#[tauri::command]
fn startup_action(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) -> Option<TrayActionPayload> {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || file_drop::install(handle));
    rt.ready.store(true, Ordering::SeqCst);
    rt.startup.lock().unwrap().take()
}

#[tauri::command]
fn get_wallpaper(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) -> WallpaperInfo {
    compute_wallpaper_info(&app, &rt)
}

#[tauri::command]
fn refresh_wallpaper(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) -> WallpaperInfo {
    compute_wallpaper_info(&app, &rt)
}

#[tauri::command]
async fn list_desktop_entries(
    rt: State<'_, Arc<SharedRuntime>>,
) -> Result<Vec<DesktopEntry>, String> {
    let dir = rt.icon_cache_dir();
    let desktop = rt.desktop.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || scan_desktop_entries(&dir, &desktop))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn import_paths(
    rt: State<'_, Arc<SharedRuntime>>,
    paths: Vec<String>,
) -> Result<Vec<FolderItem>, String> {
    let dir = rt.icon_cache_dir();
    tauri::async_runtime::spawn_blocking(move || build_items_from_paths(&dir, &paths))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_files(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
) -> Result<Vec<FolderItem>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("选择要添加到文件夹的应用或文件")
        .pick_files(move |files| {
            let paths: Vec<String> = files
                .unwrap_or_default()
                .into_iter()
                .filter_map(|fp| fp.into_path().ok())
                .map(|p| p.to_string_lossy().to_string())
                .collect();
            let _ = tx.send(paths);
        });
    let paths = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or_default())
        .await
        .map_err(|e| e.to_string())?;
    import_paths(rt, paths).await
}

#[tauri::command]
async fn pick_folders(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
) -> Result<Vec<FolderItem>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("选择要引用的本地文件夹")
        .pick_folders(move |dirs| {
            let paths: Vec<String> = dirs
                .unwrap_or_default()
                .into_iter()
                .filter_map(|fp| fp.into_path().ok())
                .map(|p| p.to_string_lossy().to_string())
                .collect();
            let _ = tx.send(paths);
        });
    let paths = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or_default())
        .await
        .map_err(|e| e.to_string())?;
    import_paths(rt, paths).await
}

#[tauri::command]
async fn pick_mapping(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().set_title("映射文件夹").blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned())
    }).await.map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct DirectoryItem {
    #[serde(flatten)]
    item: FolderItem,
    modified: u64,
    size: u64,
}
impl std::ops::Deref for DirectoryItem {
    type Target = FolderItem;
    fn deref(&self) -> &FolderItem { &self.item }
}

#[derive(Serialize)]
struct DirectorySnapshot {
    revision: String,
    items: Vec<DirectoryItem>,
}

fn scan_directory(path: &Path, previous: &str, cache: &Path) -> std::io::Result<Option<DirectorySnapshot>> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    use std::os::windows::fs::MetadataExt;

    let mut entries = Vec::new();
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        let Ok(meta) = entry.metadata() else { continue; };
        if meta.file_attributes() & 0x06 != 0 { continue; } // Hidden and system
        entries.push((entry.file_name(), meta.is_dir(), meta.last_write_time(), meta.len()));
    }
    entries.sort_unstable();
    let mut hash = DefaultHasher::new();
    // Unchanged polls only sort and hash names. Join the common directory
    // prefix once per item only when returning an updated snapshot.
    path.hash(&mut hash);
    entries.hash(&mut hash);
    let revision = hash.finish().to_string();
    if revision == previous { return Ok(None); }

    let items = entries.into_iter().map(|(name, dir, modified, size)| {
        let p = path.join(&name);
        let target_path = p.to_string_lossy().into_owned();
        let kind = if dir { "folder".to_owned() } else { classify_extension(&p) };
        let icon_url = if kind == "app" {
            ensure_icon_url(cache, &target_path)
        } else { String::new() };
        DirectoryItem { modified: modified / 10_000, size, item: FolderItem {
            id: target_path.clone(),
            name: p.file_name().unwrap_or_default().to_string_lossy().into_owned(),
            target_path, kind, icon_url, pinned: false, launch_count: 0, last_launched_at: 0,
        }
    }}).collect();
    Ok(Some(DirectorySnapshot { revision, items }))
}

#[tauri::command]
async fn list_directory(rt: State<'_, Arc<SharedRuntime>>, path: String, previous: String)
    -> Result<Option<DirectorySnapshot>, String>
{
    let cache = rt.icon_cache_dir();
    let desktop = rt.desktop.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if path != "aura:desktop" { return scan_directory(Path::new(&path), &previous, &cache); }
        let public = PathBuf::from(std::env::var("PUBLIC").unwrap_or_else(|_| r"C:\Users\Public".into())).join("Desktop");
        let (a,b) = previous.split_once(':').unwrap_or(("", ""));
        let shared = public != desktop && public.is_dir();
        let first = scan_directory(&desktop, a, &cache)?;
        let second = if shared { scan_directory(&public, b, &cache)? } else { None };
        if first.is_none() && second.is_none() && (shared || b == "-") { return Ok(None); }
        let mut out = match first { Some(v) => v, None => scan_directory(&desktop, "", &cache)?.unwrap() };
        out.revision.push(':');
        if shared {
            let extra = match second { Some(v) => v, None => scan_directory(&public, "", &cache)?.unwrap() };
            out.revision.push_str(&extra.revision);
            out.items.extend(extra.items);
        } else { out.revision.push('-'); }
        Ok(Some(out))
    })
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
fn launch_item(rt: State<'_, Arc<SharedRuntime>>, mut target_path: String) -> LaunchResult {
    if target_path == "aura:desktop" { target_path = rt.desktop.lock().unwrap().to_string_lossy().into_owned(); }
    match win32::open_path(&target_path) {
        Ok(()) => LaunchResult {
            ok: true,
            error: None,
        },
        Err(e) => LaunchResult {
            ok: false,
            error: Some(e),
        },
    }
}

#[tauri::command]
fn open_item_location(target_path: String) {
    win32::show_in_folder(&target_path);
}

#[tauri::command]
fn update_hit_rects(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>, rects: Vec<Rect>) {
    {
        let mut current = rt.hit_rects.lock().unwrap();
        if *current == rects && rt.region_ready.load(Ordering::SeqCst) { return; }
        occlusion::update_cards(&rects);
        *current = rects;
    }
    // While dragging the window is already expanded. Apply the latest
    // rectangles once, when the last drag or reflow finishes.
    if !rt.drag_active.load(Ordering::SeqCst) { apply_hit_region(&app, &rt); }
}

fn apply_hit_region(app: &AppHandle, rt: &SharedRuntime) {
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(hwnd) = win.hwnd() {
            let rects = rt.hit_rects.lock().unwrap().clone();
            let has_overlay = app.get_webview_window("overlay").is_some();
            // When the dedicated overlay window hosts modals, main only expands its region for desktop drag/reflow.
            let full = rt.drag_active.load(Ordering::SeqCst)
                || (!has_overlay && rt.modal_active.load(Ordering::SeqCst));
            let ok = win32::apply_region(
                hwnd.0 as isize,
                &rects,
                1.0,
                full,
            );
            if rt.region_ready.swap(ok, Ordering::SeqCst) != ok {
                if win.set_ignore_cursor_events(!ok).is_err() {
                    rt.region_ready.store(false, Ordering::SeqCst);
                }
            }
        }
    }
}

fn sync_window_bounds(win: &tauri::WebviewWindow, pos: PhysicalPosition<i32>, size: PhysicalSize<u32>) {
    if win.outer_position().ok() != Some(pos) {
        let _ = win.set_position(pos);
    }
    if win.inner_size().ok() != Some(size) {
        let _ = win.set_size(size);
    }
}

pub(crate) fn refresh_display(app: &AppHandle, rt: &SharedRuntime) {
    let info = compute_wallpaper_info(app, rt);
    let (x, y, width, height) = desktop_bounds(app);
    *rt.work_origin_phys.lock().unwrap() = (x, y);
    if let Some(win) = app.get_webview_window("main") {
        sync_window_bounds(&win, PhysicalPosition::new(x, y), PhysicalSize::new(width, height));
    }
    apply_hit_region(app, rt);
    let _ = app.emit("aura://wallpaper-changed", info);
}

#[tauri::command]
fn overlay_visible(window: tauri::WebviewWindow) -> bool {
    window.label() == "overlay" && window.is_visible().unwrap_or(false)
}

#[tauri::command]
fn recover_overlay(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>, force: bool) -> Result<(), String> {
    let Some(overlay) = app.get_webview_window("overlay") else {
        return Err("展开窗口不存在".into());
    };
    if !force && overlay.is_visible().unwrap_or(false) { return Ok(()); }
    rt.modal_active.store(false, Ordering::SeqCst);
    let _ = overlay.set_ignore_cursor_events(true);
    let _ = overlay.set_focusable(false);
    let _ = overlay.hide();
    webview_memory_target(&overlay, false);
    overlay.reload().map_err(|e| e.to_string())
}

#[tauri::command]
fn overlay_dispatch(app: AppHandle, action: serde_json::Value) -> Result<(), String> {
    app.emit_to("main", "aura://overlay-action", action).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_drag_active(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>, active: bool) {
    if active {
        deactivate_inline_edit(&app, &rt, false);
    }
    if rt.drag_active.swap(active, Ordering::SeqCst) == active {
        return;
    }
    apply_hit_region(&app, &rt);
    // The pinned window procedure already enforces HWND_BOTTOM. Dragging
    // changes only the input region, never the desktop window's Z-order.
}

fn deactivate_inline_edit(app: &AppHandle, rt: &SharedRuntime, release_desktop_focus: bool) {
    if !rt.inline_edit_active.swap(false, Ordering::SeqCst) {
        return;
    }
    win32::set_inline_edit_active(false);
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(hwnd) = win.hwnd() {
            let hwnd_val = hwnd.0 as isize;
            if release_desktop_focus
                && !rt.modal_active.load(Ordering::SeqCst)
                && win32::get_foreground_hwnd() == hwnd_val
                && !win32::is_mouse_button_down()
            {
                win32::focus_desktop();
            }
            let _ = win.set_focusable(false);
            let pinned = rt.app_state.lock().unwrap().settings.pin_to_desktop;
            if pinned {
                win32::pin_bottom(hwnd_val);
            }
        }
    }
}

#[tauri::command]
fn set_inline_edit_active(
    window: tauri::WebviewWindow,
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    active: bool,
) {
    if window.label() != "main" {
        return;
    }
    if active {
        if rt.modal_active.load(Ordering::SeqCst) {
            return;
        }
        rt.inline_edit_active.store(true, Ordering::SeqCst);
        win32::set_inline_edit_active(true);
        webview_memory_target(&window, true);
        let _ = window.set_focusable(true);
        if let Ok(hwnd) = window.hwnd() {
            let hwnd_val = hwnd.0 as isize;
            win32::focus_bottom_window(hwnd_val);
            let _ = window.set_focus();
            let pinned = rt.app_state.lock().unwrap().settings.pin_to_desktop;
            if pinned {
                win32::pin_bottom(hwnd_val);
            }
        } else {
            let _ = window.set_focus();
        }
    } else {
        deactivate_inline_edit(&app, &rt, true);
    }
}

// A cache hint only. Keep rendering, timers and IPC live even when idle.
#[tauri::command]
fn set_desktop_idle(window: tauri::WebviewWindow, idle: bool) {
    if window.label() == "main" {
        webview_memory_target(&window, !idle);
    }
}

fn webview_memory_target(window: &tauri::WebviewWindow, active: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;
    let _ = window.with_webview(move |view| unsafe {
        if let Ok(core) = view.controller().CoreWebView2().and_then(|v| v.cast::<ICoreWebView2_19>()) {
            let _ = core.SetMemoryUsageTargetLevel(if active {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            });
        }
    });
}

#[tauri::command]
fn set_modal_active(window: tauri::WebviewWindow, app: AppHandle, rt: State<'_, Arc<SharedRuntime>>, active: bool, monitor: Option<String>) {
    // A premature call from main must never reveal a blank input-capturing overlay.
    if window.label() != "overlay" && app.get_webview_window("overlay").is_some() {
        return;
    }
    if active {
        deactivate_inline_edit(&app, &rt, false);
    }
    if rt.modal_active.swap(active, Ordering::SeqCst) == active && !active {
        return;
    }
    // Primary path: dedicated overlay window floats on top while main stays permanently pinned at desktop bottom!
    if let Some(ov) = app.get_webview_window("overlay") {
        if active {
            rt.tray_menu_active.store(false, Ordering::SeqCst);
            rt.tray_menu_from_tray.store(false, Ordering::SeqCst);
            let fg = win32::get_foreground_hwnd();
            if fg != 0 && win32::hwnd_pid(fg) != std::process::id() {
                rt.prev_foreground.store(fg, Ordering::SeqCst);
            }
            let (_, _, wx, wy, ww, wh, scale, _, _, _, _) = get_metrics(&app, monitor.as_deref());
            let (x, y) = ((wx * scale).round() as i32, (wy * scale).round() as i32);
            sync_window_bounds(
                &ov,
                PhysicalPosition::new(x, y),
                PhysicalSize::new((ww * scale).round() as u32, (wh * scale).round() as u32),
            );
            webview_memory_target(&ov, true);
            let _ = ov.show();
            let _ = ov.set_ignore_cursor_events(false);
            let _ = ov.set_focusable(true);
            if let Ok(hwnd) = ov.hwnd() {
                win32::clear_topmost(hwnd.0 as isize);
                win32::bring_top(hwnd.0 as isize);
            }
            let _ = ov.set_focus();
        } else {
            rt.tray_menu_active.store(false, Ordering::SeqCst);
            let from_tray = rt.tray_menu_from_tray.swap(false, Ordering::SeqCst);
            let prev = rt.prev_foreground.swap(0, Ordering::SeqCst);
            if let Ok(hwnd) = ov.hwnd() {
                win32::clear_topmost(hwnd.0 as isize);
                win32::restore_foreground_before_hide(hwnd.0 as isize, prev, from_tray);
            }
            let _ = ov.set_focusable(false);
            let _ = ov.set_ignore_cursor_events(true);
            let _ = ov.hide();
            webview_memory_target(&ov, false);
        }
        // Opening or dismissing a modal must not reposition the desktop HWND.
        // KEEP_BOTTOM stays set for the lifetime of the pinned desktop.
        return;
    }

    // Legacy single-window fallback (if overlay window is absent).
    if active {
        apply_hit_region(&app, &rt);
        if let Some(win) = app.get_webview_window("main") {
            if let Ok(hwnd) = win.hwnd() {
                let hwnd_val = hwnd.0 as isize;
                win32::set_keep_bottom(false);
                let _ = win.set_ignore_cursor_events(false);
                let _ = win.set_focusable(true);
                win32::bring_top(hwnd_val);
                let _ = win.set_focus();
            }
        }
    } else {
        if let Some(win) = app.get_webview_window("main") {
            if let Ok(hwnd) = win.hwnd() {
                let hwnd_val = hwnd.0 as isize;
                let _ = win.set_focusable(false);
                let pinned = rt.app_state.lock().unwrap().settings.pin_to_desktop;
                win32::set_keep_bottom(pinned);
                if pinned {
                    win32::pin_bottom(hwnd_val);
                }
            }
        }
        apply_hit_region(&app, &rt);
    }
}

#[tauri::command]
fn dismiss_to_desktop_right_click(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) {
    rt.modal_active.store(false, Ordering::SeqCst);
    rt.tray_menu_active.store(false, Ordering::SeqCst);
    rt.tray_menu_from_tray.store(false, Ordering::SeqCst);
    rt.prev_foreground.store(0, Ordering::SeqCst);
    // Focus desktop while our overlay still holds foreground rights before hiding it.
    win32::focus_desktop();
    if let Some(ov) = app.get_webview_window("overlay") {
        if let Ok(hwnd) = ov.hwnd() {
            win32::clear_topmost(hwnd.0 as isize);
        }
        let _ = ov.set_focusable(false);
        let _ = ov.set_ignore_cursor_events(true);
        let _ = ov.hide();
        webview_memory_target(&ov, false);
    }
    let _ = app.emit_to(
        "main",
        "aura://overlay-action",
        serde_json::json!({ "type": "close-all" }),
    );
    let main_raw = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    if let Some((cx, cy)) = win32::get_cursor_pos() {
        std::thread::spawn(move || {
            win32::passthrough_right_click_when_ready(main_raw, cx, cy);
        });
    }
}

#[tauri::command]
fn get_desktop_icons_visible() -> bool {
    win32::get_desktop_icons_visible()
}

#[tauri::command]
fn set_desktop_icons_visible(rt: State<'_, Arc<SharedRuntime>>, visible: bool) -> bool {
    let ok = win32::set_desktop_icons_visible(visible);
    if ok {
        rt.did_hide_icons.store(!visible, Ordering::SeqCst);
    }
    ok
}

#[tauri::command]
fn get_context_menu_registered() -> bool {
    win32::is_context_menu_registered()
}

#[tauri::command]
fn set_context_menu_registered(enabled: bool) -> Result<bool, String> {
    if win32::set_context_menu_registered(enabled) {
        Ok(enabled)
    } else {
        Err("无法修改右键菜单".into())
    }
}

#[tauri::command]
fn get_data_dir_info(rt: State<'_, Arc<SharedRuntime>>) -> storage::DataDirInfo {
    storage::data_dir_info(&rt.data_dir())
}

#[tauri::command]
async fn pick_data_dir(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择 Aura 数据存放目录")
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_data_dir(path: String) -> storage::DataDirInspection {
    storage::inspect_dir(Path::new(&path))
}

fn apply_data_dir_switch(
    app: &AppHandle,
    rt: &SharedRuntime,
    new_dir: PathBuf,
    migrate: bool,
) -> Result<storage::DataDirInfo, String> {
    if !new_dir.is_absolute() {
        return Err("请选择有效的绝对路径".into());
    }
    if !storage::is_dir_writable(&new_dir) {
        return Err("目标目录不可写，请选择其他位置".into());
    }
    let old_dir = rt.data_dir();
    if storage::paths_equal(&old_dir, &new_dir) {
        return Ok(storage::data_dir_info(&old_dir));
    }
    let _google_guard=google::directory_guard()?;
    if migrate {
        let cur_state = rt.app_state.lock().unwrap().clone();
        let _ = save_state_file(&old_dir.join("state.json"), &cur_state);
        planner::flush_current();
        storage::migrate_data_files(&old_dir, &new_dir)?;
    }
    let default_dir = storage::default_data_dir();
    let custom_opt = if storage::paths_equal(&new_dir, &default_dir) {
        None
    } else {
        Some(new_dir.as_path())
    };
    storage::save_bootstrap_data_dir(custom_opt)?;
    let _ = fs::create_dir_all(new_dir.join("icons"));
    *rt.data_dir.write().unwrap() = new_dir.clone();

    if !migrate {
        let desktop = rt.desktop.lock().unwrap().clone();
        let (_, _, _, _, ww, wh, _, _, _, _, _) = get_metrics(app, None);
        if let Ok(reloaded) = load_or_init_state(
            &new_dir.join("state.json"),
            &new_dir.join("icons"),
            &desktop,
            ww,
            wh,
        ) {
            *rt.app_state.lock().unwrap() = reloaded;
        }
    }

    mail::set_data_dir(new_dir.clone());
    planner::set_data_dir(new_dir.clone());
    google::start(app.clone(),new_dir.clone());
    mcp::set_data_dir(new_dir.clone());

    let info = storage::data_dir_info(&new_dir);
    let _ = app.emit("aura://data-dir-changed", &info);
    Ok(info)
}

#[tauri::command]
fn set_data_dir(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    path: String,
    migrate: bool,
) -> Result<storage::DataDirInfo, String> {
    apply_data_dir_switch(&app, &rt, PathBuf::from(path.trim()), migrate)
}

#[tauri::command]
fn reset_data_dir(
    app: AppHandle,
    rt: State<'_, Arc<SharedRuntime>>,
    migrate: bool,
) -> Result<storage::DataDirInfo, String> {
    apply_data_dir_switch(&app, &rt, storage::default_data_dir(), migrate)
}

#[tauri::command]
fn open_data_dir(rt: State<'_, Arc<SharedRuntime>>) -> Result<(), String> {
    let dir = rt.data_dir();
    let _ = fs::create_dir_all(&dir);
    win32::open_path(&dir.to_string_lossy())
}

#[tauri::command]
fn quit_app(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) {
    file_drop::uninstall();
    rt.ready.store(false, Ordering::SeqCst);
    app.exit(0);
}

fn emit_tray_action(app: &AppHandle, action: &str, payload: Option<serde_json::Value>) {
    let _ = app.emit(
        "aura://tray-action",
        TrayActionPayload {
            action: action.to_string(),
            payload,
        },
    );
}

fn main() {
    mcp::try_run_stdio();
    agent::cli();
    win32::enable_dark_menus();
    win32::allow_single_instance_ipc();
    win32::sync_context_menu_dedupe();
    let data_dir = storage::resolve_data_dir();
    let _ = fs::create_dir_all(data_dir.join("icons"));
    let initial_palette = app_icon::load_cached_palette(&data_dir);

    let rt = Arc::new(SharedRuntime {
        data_dir: std::sync::RwLock::new(data_dir.clone()),
        desktop: Mutex::new(PathBuf::new()),
        startup: Mutex::new(None),
        ready: AtomicBool::new(false),
        state_loaded: AtomicBool::new(false),
        app_state: Mutex::new(AppStateData {
            folders: Vec::new(),
            widgets: Vec::new(),
            icons: Vec::new(),
            settings: AppSettings::default(),
        }),
        monitor_paths: Mutex::new(std::collections::HashMap::new()),
        wallpaper_path: Mutex::new(win32::get_wallpaper_path()),
        hit_rects: Mutex::new(Vec::new()),
        region_ready: AtomicBool::new(false),
        modal_active: AtomicBool::new(false),
        inline_edit_active: AtomicBool::new(false),
        drag_active: AtomicBool::new(false),
        did_hide_icons: AtomicBool::new(false),
        prev_foreground: AtomicIsize::new(0),
        work_origin_phys: Mutex::new((0, 0)),
        dynamic_palette: Mutex::new(initial_palette),
        applied_icon_hash: Mutex::new(String::new()),
        current_ico_path: Mutex::new(None),
        icon_sync_rev: std::sync::atomic::AtomicU64::new(0),
        tray_menu_active: AtomicBool::new(false),
        tray_menu_seq: std::sync::atomic::AtomicU64::new(0),
        tray_menu_from_tray: AtomicBool::new(false),
        extensions_rev: std::sync::atomic::AtomicU64::new(1),
    });

    let rt_proto = Arc::clone(&rt);
    let rt_setup = Arc::clone(&rt);
    let rt_single = Arc::clone(&rt);

    tauri::Builder::default()
        .manage(agent::Inbox::new())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(move |app, argv, _cwd| {
            agent::notify(app, &argv);
            if let Some(arg) = argv.iter().find(|a| a.starts_with("--action=")) {
                let act = &arg["--action=".len()..];
                let (ox, oy) = *rt_single.work_origin_phys.lock().unwrap();
                let payload = win32::get_cursor_pos().map(|(cx, cy)| {
                    serde_json::json!({
                        "x": cx - ox,
                        "y": cy - oy,
                    })
                });
                emit_tray_action(app, act, payload);
            }
        }))
        .register_uri_scheme_protocol("aura-media", move |_ctx, request| {
            let uri = request.uri().to_string();
            let path_part = request.uri().path();
            if uri.contains("/icon/") {
                if let Some(fname) = Path::new(path_part).file_name().and_then(|n| n.to_str()) {
                    let full = rt_proto.icon_cache_dir().join(fname);
                    if let Ok(bytes) = fs::read(full) {
                        return Response::builder()
                            .status(200)
                            .header("Content-Type", "image/png")
                            .header("Cache-Control", "public, max-age=86400, immutable")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap();
                    }
                }
                return Response::builder().status(404).body(Vec::new()).unwrap();
            }

            if uri.contains("/wallpaper/") {
                let key = path_part.rsplit('/').next().unwrap_or("");
                let wp_opt = if key == "current" {
                    rt_proto.wallpaper_path.lock().unwrap().clone()
                } else {
                    rt_proto.monitor_paths.lock().unwrap().get(key).cloned()
                };
                if let Some(wp) = wp_opt {
                    if let Ok(bytes) = fs::read(wp) {
                        let mime = if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
                            "image/png"
                        } else if bytes.starts_with(&[0x42, 0x4D]) {
                            "image/bmp"
                        } else if bytes.len() >= 12
                            && &bytes[0..4] == b"RIFF"
                            && &bytes[8..12] == b"WEBP"
                        {
                            "image/webp"
                        } else {
                            "image/jpeg"
                        };
                        return Response::builder()
                            .status(200)
                            .header("Content-Type", mime)
                            .header("Cache-Control", "public, max-age=3600, immutable")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap();
                    }
                }
                return Response::builder().status(404).body(Vec::new()).unwrap();
            }

            if path_part.starts_with("/ext/") {
                if let Some((mime, bytes)) =
                    extensions::serve_extension_asset(&rt_proto.data_dir(), path_part)
                {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", mime)
                        .header("Cache-Control", "no-store")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap();
                }
                return Response::builder().status(404).body(Vec::new()).unwrap();
            }

            if uri.contains("/cover/") {
                let key = path_part.rsplit('/').next().unwrap_or("");
                if let Some((mime, bytes)) = widgets::media_cover(key) {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", mime)
                        .header("Cache-Control", "public, max-age=3600, immutable")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap();
                }
                return Response::builder().status(404).body(Vec::new()).unwrap();
            }

            Response::builder().status(400).body(Vec::new()).unwrap()
        })
        .manage(rt)
        .invoke_handler(tauri::generate_handler![
            agent::agent_ready,
            agent::agent_read,
            agent::agent_reply,
            get_state,
            list_monitors,
            desktop_displays,
            startup_action,
            save_state,
            get_wallpaper,
            refresh_wallpaper,
            list_desktop_entries,
            import_paths,
            pick_files,
            pick_folders,
            pick_mapping,
            list_directory,
            inbox::notifications,
            system_notifications::read_windows_notifications,
            system_notifications::live_notifications,
            library::browse_files,
            inbox::unread_count,
            library::layout_library,
            library::start_menu_entries,
            library::cabinet_metadata,
            launch_item,
            open_item_location,
            update_hit_rects,
            overlay_dispatch,
            widgets::system_metrics,
            widgets::media_session,
            google::google_action,
            planner::planner_load,
            planner::planner_save,
            planner::planner_test_reminder,
            mcp::mcp_get_status,
            mcp::mcp_set_server_config,
            mcp::mcp_create_client,
            mcp::mcp_update_client,
            mcp::mcp_rotate_client_token,
            mcp::mcp_delete_client,
            mcp::mcp_get_client_config,
            mcp::mcp_resolve_confirmation,
            mcp::mcp_list_pending_confirmations,
            get_data_dir_info,
            pick_data_dir,
            inspect_data_dir,
            set_data_dir,
            reset_data_dir,
            open_data_dir,
            extensions::extensions_list,
            extensions::extensions_reload,
            extensions::extensions_import_material,
            extensions::extensions_import_widget,
            extensions::extensions_delete,
            extensions::extensions_create_sample,
            extensions::extensions_open_dir,
            extensions::extensions_open_spec,
            extensions::extensions_get_spec,
            extensions::extensions_open_external_url,
            widgets::control_center,
            widgets::control_center_action,
            widgets::set_control_level,
            mail::mail_list_accounts,
            mail::mail_get_account,
            mail::mail_save_account,
            mail::mail_delete_account,
            mail::mail_test_account,
            mail::mail_get_cached_inbox,
            mail::mail_sync_inbox,
            mail::mail_read_message,
            mail::mail_mark_seen,
            mail::mail_list_folders,
            mail::mail_fetch_folder,
            mail::mail_toggle_flag,
            mail::mail_move_message,
            mail::mail_delete_permanent,
            mail::mail_send_message,
            mail::mail_test_notification,
            mail::mail_open_external_url,
            mail::mail_open_window,
            overlay_visible,
            recover_overlay,
            set_drag_active,
            set_inline_edit_active,
            set_desktop_idle,
            set_modal_active,
            dismiss_to_desktop_right_click,
            get_desktop_icons_visible,
            set_desktop_icons_visible,
            get_context_menu_registered,
            set_context_menu_registered,
            sync_dynamic_app_icon,
            tray_menu_command,
            get_desktop_shortcut_exists,
            set_desktop_shortcut,
            quit_app,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            library::register_search(handle.clone());
            inbox::init(handle.clone());
            let active_dir = rt_setup.data_dir();
            mail::init(handle.clone(), active_dir.clone());
            planner::init(handle.clone(), active_dir.clone());
            google::start(handle.clone(),active_dir);
            agent::notify(&handle, &std::env::args().collect::<Vec<_>>());
            let desktop = handle.path().desktop_dir()?;
            *rt_setup.desktop.lock().unwrap() = desktop.clone();
            let (_, _, _, _, ww, wh, _, _, _, _, _) = get_metrics(&handle, None);
            let initial_state = load_or_init_state(&rt_setup.state_file(), &rt_setup.icon_cache_dir(), &desktop, ww, wh)?;
            let pinned = initial_state.settings.pin_to_desktop;
            // Only prune old hash-named cache entries, never imported files.
            let mut keep: HashSet<String> = initial_state.folders.iter().flat_map(|f| &f.items)
                .filter_map(|i| i.icon_url.rsplit('/').next().map(String::from)).collect();
            for widget in &initial_state.widgets {
                if let Some(items) = widget
                    .config
                    .as_ref()
                    .and_then(|c| c.get("items"))
                    .and_then(|v| v.as_array())
                {
                    for entry in items {
                        if let Some(name) = entry
                            .get("iconUrl")
                            .and_then(|v| v.as_str())
                            .and_then(|u| u.rsplit('/').next())
                        {
                            keep.insert(name.to_string());
                        }
                    }
                }
            }
            for icon in &initial_state.icons {
                if let Some(name) = icon.item.icon_url.rsplit('/').next() {
                    if !name.is_empty() {
                        keep.insert(name.to_string());
                    }
                }
            }
            let cache = rt_setup.icon_cache_dir();
            std::thread::spawn(move || {
                if let Ok(files) = fs::read_dir(cache) {
                    for entry in files.flatten() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if name.len() == 44 && name.ends_with(".png") && name.bytes().take(40).all(|c| c.is_ascii_hexdigit())
                            && !keep.contains(&name) && entry.metadata().and_then(|m| m.modified()).ok()
                                .and_then(|m| m.elapsed().ok()).is_some_and(|age| age.as_secs() > 30 * 86400) {
                            let _ = fs::remove_file(entry.path());
                        }
                    }
                }
            });
            let (_, _, wx, wy, ww, wh, scale, _, _, _, _) = get_metrics(&handle, initial_state.settings.monitor.as_deref());
            let (vx, vy, vw, vh) = desktop_bounds(&handle);
            *rt_setup.work_origin_phys.lock().unwrap() = (vx, vy);

            if let Some(action) = std::env::args().find_map(|a| a.strip_prefix("--action=").map(String::from)) {
                let payload = win32::get_cursor_pos().map(|(x,y)| serde_json::json!({"x": x - vx, "y": y - vy}));
                *rt_setup.startup.lock().unwrap() = Some(TrayActionPayload { action, payload });
            }
            *rt_setup.app_state.lock().unwrap() = initial_state;
            rt_setup.state_loaded.store(true, Ordering::SeqCst);
            mcp::init(handle.clone(), Arc::clone(&rt_setup));

            if let Some(ov) = app.get_webview_window("overlay") {
                if let Ok(hwnd) = ov.hwnd() {
                    win32::setup_overlay_window(hwnd.0 as isize);
                }
                let phys_x = (wx * scale).round() as i32;
                let phys_y = (wy * scale).round() as i32;
                let phys_w = (ww * scale).round() as u32;
                let phys_h = (wh * scale).round() as u32;
                let _ = ov.set_position(PhysicalPosition::new(phys_x, phys_y));
                let _ = ov.set_size(PhysicalSize::new(phys_w, phys_h));
                let _ = ov.set_ignore_cursor_events(true);
                let _ = ov.set_focusable(false);
                let _ = ov.hide();
                webview_memory_target(&ov, false);
                let ov_handle = handle.clone();
                let ov_rt = Arc::clone(&rt_setup);
                ov.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        // Alt+F4 is an escape hatch even if the WebView stopped processing events.
                        ov_rt.modal_active.store(false, Ordering::SeqCst);
                        ov_rt.tray_menu_active.store(false, Ordering::SeqCst);
                        ov_rt.tray_menu_from_tray.store(false, Ordering::SeqCst);
                        if let Some(overlay) = ov_handle.get_webview_window("overlay") {
                            if let Ok(hwnd) = overlay.hwnd() {
                                win32::clear_topmost(hwnd.0 as isize);
                            }
                            let _ = overlay.set_ignore_cursor_events(true);
                            let _ = overlay.set_focusable(false);
                            let _ = overlay.hide();
                            webview_memory_target(&overlay, false);
                        }
                        let _ = ov_handle.emit_to("overlay", "aura://tray-menu-close", ());
                        let _ = ov_handle.emit_to(
                            "main",
                            "aura://overlay-action",
                            serde_json::json!({ "type": "close-all" }),
                        );
                    }
                    WindowEvent::Focused(false) => {
                        let _ = ov_handle.emit("aura://overlay-blur", ());
                    }
                    WindowEvent::DragDrop(event) => {
                        let origin = *ov_rt.work_origin_phys.lock().unwrap();
                        let offset = ov_handle.get_webview_window("overlay").and_then(|w| w.inner_position().ok())
                            .map(|p| (p.x - origin.0, p.y - origin.1)).unwrap_or_default();
                        let (phase, paths, x, y) = match event {
                            DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } =>
                                ("over", vec![], position.x, position.y),
                            DragDropEvent::Drop { paths, position } =>
                                ("drop", paths.iter().map(|p| p.to_string_lossy().into_owned()).collect(), position.x, position.y),
                            DragDropEvent::Leave => ("leave", vec![], 0.0, 0.0),
                            _ => return,
                        };
                        let _ = ov_handle.emit("aura://file-drop", FileDropPayload {
                            phase, paths, x: x + offset.0 as f64, y: y + offset.1 as f64,
                        });
                    }
                    _ => {}
                });
            }

            if let Some(win) = app.get_webview_window("main") {
                sync_window_bounds(&win, PhysicalPosition::new(vx, vy), PhysicalSize::new(vw, vh));
                let _ = win.set_ignore_cursor_events(true);
                let _ = win.set_focusable(false);
                if let Ok(hwnd) = win.hwnd() {
                    win32::attach_owner_to_desktop(hwnd.0 as isize, pinned);
                }
                let _ = win.show();
                if let Ok(hwnd) = win.hwnd() {
                    if pinned {
                        win32::pin_bottom(hwnd.0 as isize);
                    }
                    occlusion::start(handle.clone(), hwnd.0 as isize);
                }

                // Forward native Windows file drag-and-drop paths + DIP position to React
                let drop_handle = handle.clone();
                let drop_rt = Arc::clone(&rt_setup);
                let (tx, rx) = std::sync::mpsc::sync_channel(1);
                let _ = win32::DISPLAY_EVENTS.set(tx.clone());
                let display_handle = handle.clone();
                let display_rt = rt_setup.clone();
                std::thread::spawn(move || {
                    while rx.recv().is_ok() {
                        std::thread::sleep(Duration::from_millis(180));
                        while rx.try_recv().is_ok() {}
                        let h = display_handle.clone();
                        let shared = display_rt.clone();
                        if display_handle.run_on_main_thread(move || refresh_display(&h, &shared)).is_err() { break; }
                    }
                });
                win.on_window_event(move |event| {
                    match event {
                        WindowEvent::Focused(false) => {
                            deactivate_inline_edit(&drop_handle, &drop_rt, false);
                        }
                        WindowEvent::ScaleFactorChanged { .. } | WindowEvent::ThemeChanged(_) => { let _ = tx.try_send(()); }
                        WindowEvent::CloseRequested { api, .. } if drop_rt.ready.load(Ordering::SeqCst) => {
                            api.prevent_close();
                            let _ = drop_handle.emit("aura://quit", ());
                        }
                        WindowEvent::DragDrop(event) => {
                            let (phase, paths, x, y) = match event {
                                DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } =>
                                    ("over", vec![], position.x, position.y),
                                DragDropEvent::Drop { paths, position } =>
                                    ("drop", paths.iter().map(|p| p.to_string_lossy().into_owned()).collect(), position.x, position.y),
                                DragDropEvent::Leave => ("leave", vec![], 0.0, 0.0),
                                _ => return,
                            };
                            let _ = drop_handle.emit("aura://file-drop", FileDropPayload {
                                phase, paths, x, y,
                            });
                        }
                        _ => {}
                    }
                });
            }

            // Build dynamic-icon system tray (Material 3 menu is rendered on demand in the overlay window).
            let startup_palette = rt_setup.dynamic_palette.lock().unwrap().clone();
            let startup_icon = app_icon::render_tauri_image(64, &startup_palette);
            for label in ["main", "overlay"] {
                if let Some(win) = app.get_webview_window(label) {
                    let _ = win.set_icon(app_icon::render_tauri_image(64, &startup_palette));
                }
            }

            let tray_r_app = handle.clone();
            let tray_r_rt = Arc::clone(&rt_setup);
            let tray_l_app = handle.clone();
            let tray_l_rt = Arc::clone(&rt_setup);

            let tray_ev_app = handle.clone();
            let tray_ev_rt = Arc::clone(&rt_setup);
            let hook_installed_flag = Arc::new(AtomicBool::new(false));
            let hook_flag_ev = Arc::clone(&hook_installed_flag);

            TrayIconBuilder::with_id("aura-tray")
                .icon(startup_icon)
                .tooltip("Aura")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(move |_tray, event| {
                    if hook_flag_ev.load(Ordering::SeqCst) {
                        return;
                    }
                    if let TrayIconEvent::Click {
                        button,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        match button {
                            MouseButton::Left => {
                                if tray_ev_rt.tray_menu_active.load(Ordering::SeqCst) {
                                    let _ = tray_ev_app.emit_to("overlay", "aura://tray-menu-close", ());
                                }
                                emit_tray_action(&tray_ev_app, "open-settings", None);
                            }
                            MouseButton::Right => {
                                let (cx, cy) = win32::get_cursor_pos().unwrap_or((0, 0));
                                let app_c = tray_ev_app.clone();
                                let rt_c = Arc::clone(&tray_ev_rt);
                                let _ = tray_ev_app.run_on_main_thread(move || {
                                    open_tray_menu(&app_c, &rt_c, cx, cy);
                                });
                            }
                            _ => {}
                        }
                    }
                })
                .build(app)?;

            let hooked = win32::install_tray_menu_hook(
                move |cx, cy| {
                    let app_c = tray_r_app.clone();
                    let rt_c = Arc::clone(&tray_r_rt);
                    let _ = tray_r_app.run_on_main_thread(move || {
                        open_tray_menu(&app_c, &rt_c, cx, cy);
                    });
                },
                move || {
                    if tray_l_rt.tray_menu_active.load(Ordering::SeqCst) {
                        let _ = tray_l_app.emit_to("overlay", "aura://tray-menu-close", ());
                    }
                    emit_tray_action(&tray_l_app, "open-settings", None);
                },
            );
            hook_installed_flag.store(hooked, Ordering::SeqCst);

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AuraFolders")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                system_notifications::shutdown();
                mcp::shutdown();
                file_drop::uninstall();
                let rt = app.state::<Arc<SharedRuntime>>();
                if rt.did_hide_icons.swap(false, Ordering::SeqCst) { win32::set_desktop_icons_visible(true); }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mapped_directory_tracks_changes() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let child = root.join("子目录");
        fs::create_dir_all(&child).unwrap();
        let scan = |path: &Path, rev: &str| scan_directory(path, rev, &root).unwrap();
        assert_eq!(scan(&root, "").unwrap().items[0].kind, "folder");
        let empty = scan(&child, "").unwrap();
        assert!(scan(&child, &empty.revision).is_none());
        fs::write(child.join("a.txt"), b"ok").unwrap();
        let added = scan(&child, &empty.revision).unwrap();
        assert_eq!(added.items[0].target_path, child.join("a.txt").to_string_lossy());
        fs::write(child.join("a.txt"), b"more").unwrap();
        assert_eq!(added.items[0].size, 2);
        let edited = scan(&child, &added.revision).unwrap();
        assert_eq!(edited.items[0].size, 4);
        assert!(edited.items[0].modified > 0);
        assert!(scan(&child, &edited.revision).is_none());
        fs::rename(child.join("a.txt"), child.join("b.txt")).unwrap();
        let renamed = scan(&child, &edited.revision).unwrap();
        assert_eq!(renamed.items[0].name, "b.txt");
        fs::remove_file(child.join("b.txt")).unwrap();
        assert!(scan(&child, &renamed.revision).unwrap().items.is_empty());
        fs::remove_dir(&child).unwrap();
        assert!(scan_directory(&child, "", &root).is_err());
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn recover_previous_layout_without_overwriting_damaged_file() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let path = dir.join("state.json");
        let mut data = AppStateData {
            folders: vec![],
            widgets: vec![],
            icons: vec![],
            settings: AppSettings::default(),
        };
        data.settings.icon_size = 72;
        save_state_file(&path, &data).unwrap();
        data.settings.icon_size = 44;
        save_state_file(&path, &data).unwrap();
        assert_eq!(read_state(&path).unwrap().unwrap().settings.icon_size, 44);
        fs::write(&path, b"broken").unwrap();
        let recovered = load_or_init_state(&path, &dir, &dir, 800., 600.).unwrap();
        assert_eq!(recovered.settings.icon_size, 72);
        assert_eq!(read_state(&path).unwrap().unwrap().settings.icon_size, 72);
        assert!(fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .any(|e| fs::read(e.path()).unwrap() == b"broken"));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn legacy_settings_have_defaults() {
        let settings: AppSettings = serde_json::from_str(r#"{"iconSize":64}"#).unwrap();
        assert_eq!(settings.icon_size, 64);
        assert_eq!(settings.material, "liquid");
        assert_eq!(settings.refraction, 35);
        assert!(settings.show_expanded_labels);
        let custom = AppSettings { material: "fluted".into(), show_expanded_labels: false, refraction: 43, ..settings.clone() };
        let roundtrip: AppSettings = serde_json::from_slice(&serde_json::to_vec(&custom).unwrap()).unwrap();
        assert!(!roundtrip.show_expanded_labels);
        assert_eq!((roundtrip.material.as_str(), roundtrip.refraction), ("google", 43));
        assert!(settings.monitor.is_none() && settings.pin_to_desktop);
    }

    #[test]
    fn normalize_icon_strips_jumbo_frame_and_preserves_normal_and_aspect_ratio() {
        // 1. Windows Shell Jumbo fallback frame: 256x256 with faint border at (2..254) and 60x60 icon in center.
        let mut jumbo = vec![0u8; 256 * 256 * 4];
        for i in 2..254 {
            for &(x, y) in &[(i, 2), (i, 253), (2, i), (253, i)] {
                let p = (y * 256 + x) * 4;
                jumbo[p] = 180;
                jumbo[p + 1] = 180;
                jumbo[p + 2] = 180;
                jumbo[p + 3] = 56;
            }
        }
        for y in 98..158 {
            for x in 98..158 {
                let p = (y * 256 + x) * 4;
                jumbo[p] = 240;
                jumbo[p + 1] = 60;
                jumbo[p + 2] = 80;
                jumbo[p + 3] = 255;
            }
        }
        let (w, h, norm) = win32::normalize_icon_rgba(256, 256, jumbo, 256);
        assert_eq!((w, h), (256, 256));
        // Outer Jumbo border pixels must be fully stripped (alpha == 0).
        assert_eq!(norm[(2 * 256 + 128) * 4 + 3], 0);
        // Core icon must now fill ~88% (~225px) instead of 60px!
        assert!(norm[(24 * 256 + 128) * 4 + 3] > 200);
        assert!(norm[(230 * 256 + 128) * 4 + 3] > 200);

        // 2. Normal full-size icon (240x240 inside 256x256) stays untouched.
        let mut normal = vec![0u8; 256 * 256 * 4];
        for y in 8..248 {
            for x in 8..248 {
                let p = (y * 256 + x) * 4;
                normal[p] = 30;
                normal[p + 1] = 140;
                normal[p + 2] = 220;
                normal[p + 3] = 255;
            }
        }
        let expected = normal.clone();
        let (_, _, norm2) = win32::normalize_icon_rgba(256, 256, normal, 256);
        assert_eq!(norm2, expected);

        // 3. Non-square 2:1 icon (80x40 in 256x256) preserves 2:1 aspect ratio without stretching.
        let mut wide = vec![0u8; 256 * 256 * 4];
        for y in 108..148 {
            for x in 88..168 {
                let p = (y * 256 + x) * 4;
                wide[p] = 100;
                wide[p + 1] = 200;
                wide[p + 2] = 90;
                wide[p + 3] = 255;
            }
        }
        let (_, _, norm3) = win32::normalize_icon_rgba(256, 256, wide, 256);
        let mut min_x = 256;
        let mut max_x = 0;
        let mut min_y = 256;
        let mut max_y = 0;
        for y in 0..256 {
            for x in 0..256 {
                if norm3[(y * 256 + x) * 4 + 3] > 20 {
                    min_x = min_x.min(x);
                    max_x = max_x.max(x);
                    min_y = min_y.min(y);
                    max_y = max_y.max(y);
                }
            }
        }
        let rw = (max_x - min_x + 1) as f32;
        let rh = (max_y - min_y + 1) as f32;
        assert!((rw / rh - 2.0).abs() < 0.12, "expected ~2:1 aspect, got {rw}x{rh}");
    }

    #[test]
    fn frameless_style_sanitizer_strips_caption_and_borders() {
        // Exact style & exstyle tao applies via WindowState::set_window_flags
        let tao_main_style = 0x14CB_0000_u32;
        let clean_style = win32::sanitize_frameless_style(tao_main_style);
        assert_eq!(clean_style, 0x9400_0000_u32);

        let tao_overlay_style = 0x04CB_0000_u32;
        assert_eq!(win32::sanitize_frameless_style(tao_overlay_style), 0x8400_0000_u32);

        let tao_exstyle = 0x080C_0130_u32;
        let clean_exstyle = win32::sanitize_frameless_exstyle(tao_exstyle);
        assert_eq!(clean_exstyle, 0x080C_0030_u32);
    }

    #[test]
    fn onboarding_flag_fresh_vs_legacy_state() {
        let dir = std::env::temp_dir().join(format!("aura-onboarding-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.json");
        let fresh = load_or_init_state(&path, &dir, &dir, 1920., 1080.).unwrap();
        assert!(!fresh.settings.onboarding_completed);

        // Legacy state.json missing onboardingCompleted should deserialize as true (skip onboarding).
        let legacy_json = br#"{"folders":[],"widgets":[],"icons":[],"settings":{"material":"liquid"}}"#;
        fs::write(&path, legacy_json).unwrap();
        let legacy = load_or_init_state(&path, &dir, &dir, 1920., 1080.).unwrap();
        assert!(legacy.settings.onboarding_completed);
        let _ = fs::remove_dir_all(dir);
    }
}
