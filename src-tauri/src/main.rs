#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod win32;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use tauri::http::Response;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, DragDropEvent, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FolderItem {
    id: String,
    name: String,
    target_path: String,
    icon_url: String,
    kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FolderWidget {
    id: String,
    title: String,
    x: f64,
    y: f64,
    cols: i32,
    rows: i32,
    items: Vec<FolderItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppSettings {
    expand_mode: String,
    glass_theme: String,
    card_radius: i32,
    glass_opacity: f64,
    blur_amount: i32,
    icon_size: i32,
    show_folder_title: bool,
    snap_to_grid: bool,
    launch_at_login: bool,
    pin_to_desktop: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            expand_mode: "hyperos".into(),
            glass_theme: "auto".into(),
            card_radius: 24,
            glass_opacity: 0.34,
            blur_amount: 24,
            icon_size: 56,
            show_folder_title: true,
            snap_to_grid: true,
            launch_at_login: false,
            pin_to_desktop: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppStateData {
    folders: Vec<FolderWidget>,
    settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WallpaperInfo {
    url: Option<String>,
    screen_width: f64,
    screen_height: f64,
    work_area_x: f64,
    work_area_y: f64,
    work_area_width: f64,
    work_area_height: f64,
    is_dark: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopEntry {
    name: String,
    target_path: String,
    icon_url: String,
    kind: String,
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
    paths: Vec<String>,
    x: f64,
    y: f64,
}

struct SharedRuntime {
    icon_cache_dir: PathBuf,
    state_file: PathBuf,
    app_state: Mutex<AppStateData>,
    wallpaper_path: Mutex<Option<String>>,
    hit_rects: Mutex<Vec<Rect>>,
    modal_active: AtomicBool,
    did_hide_icons: AtomicBool,
    work_origin_phys: Mutex<(i32, i32)>,
    scale_factor: Mutex<f64>,
}

fn get_data_dir() -> PathBuf {
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."));
    base.join("AuraFolders")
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
    hasher.update(format!("{}|{}", target.to_lowercase(), sig).as_bytes());
    hex::encode(hasher.finalize())
}

fn classify_path(p: &Path) -> String {
    if p.is_dir() {
        return "folder".into();
    }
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
    if win32::extract_icon_png(target_path, &out_png, 256) {
        format!("http://aura-media.localhost/icon/{}.png", key)
    } else {
        String::new()
    }
}

fn build_items_from_paths(icon_cache_dir: &Path, paths: &[String]) -> Vec<FolderItem> {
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
            }
        })
        .collect()
}

fn scan_desktop_entries(icon_cache_dir: &Path) -> Vec<DesktopEntry> {
    let mut dirs = Vec::new();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let d = PathBuf::from(profile).join("Desktop");
        if d.exists() {
            dirs.push(d);
        }
    }
    let pub_dir = PathBuf::from(std::env::var("PUBLIC").unwrap_or_else(|_| r"C:\Users\Public".into()))
        .join("Desktop");
    if pub_dir.exists()
        && !dirs
            .iter()
            .any(|d| d.to_string_lossy().eq_ignore_ascii_case(&pub_dir.to_string_lossy()))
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
                let disp = clean_display_name(&p).to_lowercase();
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
        ka.cmp(&kb)
            .then_with(|| clean_display_name(a).to_lowercase().cmp(&clean_display_name(b).to_lowercase()))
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

fn load_or_init_state(
    state_file: &Path,
    icon_cache_dir: &Path,
    work_width: f64,
    work_height: f64,
) -> AppStateData {
    if state_file.exists() {
        if let Ok(txt) = fs::read_to_string(state_file) {
            if let Ok(mut parsed) = serde_json::from_str::<AppStateData>(&txt) {
                // Migrate legacy electron aura-media:// URLs to Tauri http://aura-media.localhost/
                for f in &mut parsed.folders {
                    for it in &mut f.items {
                        if it.icon_url.starts_with("aura-media://") || it.icon_url.is_empty() {
                            it.icon_url = ensure_icon_url(icon_cache_dir, &it.target_path);
                        }
                    }
                }
                let _ = save_state_file(state_file, &parsed);
                return parsed;
            }
        }
    }

    let entries = scan_desktop_entries(icon_cache_dir);
    let to_item = |e: &DesktopEntry| FolderItem {
        id: Uuid::new_v4().to_string(),
        name: e.name.clone(),
        target_path: e.target_path.clone(),
        icon_url: e.icon_url.clone(),
        kind: e.kind.clone(),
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
                id: Uuid::new_v4().to_string(),
                title: "常用应用".into(),
                x: start_x,
                y: start_y,
                cols: 2,
                rows: 2,
                items: large_items,
            },
            FolderWidget {
                id: Uuid::new_v4().to_string(),
                title: "快捷收纳".into(),
                x: start_x,
                y: start_y + 230.0,
                cols: 1,
                rows: 1,
                items: small_items,
            },
        ],
        settings: AppSettings::default(),
    };
    let _ = save_state_file(state_file, &state);
    state
}

fn save_state_file(state_file: &Path, data: &AppStateData) -> Result<(), String> {
    if let Some(parent) = state_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(state_file, json).map_err(|e| e.to_string())
}

fn compute_wallpaper_info(app: &AppHandle, rt: &SharedRuntime) -> WallpaperInfo {
    let wp_path = win32::get_wallpaper_path();
    *rt.wallpaper_path.lock().unwrap() = wp_path.clone();

    let (sw, sh, wx, wy, ww, wh, scale) = get_primary_metrics(app);
    *rt.scale_factor.lock().unwrap() = scale;
    *rt.work_origin_phys.lock().unwrap() = ((wx * scale).round() as i32, (wy * scale).round() as i32);

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    WallpaperInfo {
        url: wp_path.map(|_| format!("http://aura-media.localhost/wallpaper/current?v={}", ts)),
        screen_width: sw,
        screen_height: sh,
        work_area_x: wx,
        work_area_y: wy,
        work_area_width: ww,
        work_area_height: wh,
        is_dark: false,
    }
}

fn get_primary_metrics(app: &AppHandle) -> (f64, f64, f64, f64, f64, f64, f64) {
    if let Ok(Some(mon)) = app.primary_monitor() {
        let scale = mon.scale_factor();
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
        );
    }
    (1920.0, 1080.0, 0.0, 0.0, 1920.0, 1040.0, 1.0)
}

fn create_tray_rgba_icon() -> tauri::image::Image<'static> {
    let size: usize = 32;
    let mut rgba = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let idx = (y * size + x) * 4;
            let fx = x as f32 + 0.5;
            let fy = y as f32 + 0.5;
            // Rounded square SDF for [2..30] with radius 7
            let cx = (fx - 16.0).abs() - 7.0;
            let cy = (fy - 16.0).abs() - 7.0;
            let dist = (cx.max(0.0).hypot(cy.max(0.0))) + cx.max(cy).min(0.0) - 7.0;
            if dist <= 0.5 {
                let alpha = (0.5 - dist).clamp(0.0, 1.0);
                let t = ((fx + fy) / 64.0).clamp(0.0, 1.0);
                let mut r = 96.0 * (1.0 - t) + 139.0 * t;
                let mut g = 165.0 * (1.0 - t) + 92.0 * t;
                let mut b = 250.0 * (1.0 - t) + 246.0 * t;

                // 3 white mini tiles + bottom-right 2x2 dots
                let in_tile = |x0: f32, y0: f32, w: f32| {
                    fx >= x0 && fx <= x0 + w && fy >= y0 && fy <= y0 + w
                };
                if in_tile(7.0, 7.0, 7.0)
                    || in_tile(18.0, 7.0, 7.0)
                    || in_tile(7.0, 18.0, 7.0)
                    || in_tile(18.0, 18.0, 2.8)
                    || in_tile(22.2, 18.0, 2.8)
                    || in_tile(18.0, 22.2, 2.8)
                    || in_tile(22.2, 22.2, 2.8)
                {
                    r = 255.0;
                    g = 255.0;
                    b = 255.0;
                }

                rgba[idx] = r as u8;
                rgba[idx + 1] = g as u8;
                rgba[idx + 2] = b as u8;
                rgba[idx + 3] = (alpha * 255.0) as u8;
            }
        }
    }
    tauri::image::Image::new_owned(rgba, size as u32, size as u32)
}

// ---------------- Tauri Commands ----------------

#[tauri::command]
fn get_state(rt: State<'_, Arc<SharedRuntime>>) -> AppStateData {
    rt.app_state.lock().unwrap().clone()
}

#[tauri::command]
fn save_state(rt: State<'_, Arc<SharedRuntime>>, state: AppStateData) -> Result<(), String> {
    let prev_login = rt.app_state.lock().unwrap().settings.launch_at_login;
    if state.settings.launch_at_login != prev_login {
        win32::set_launch_at_login(state.settings.launch_at_login);
    }
    *rt.app_state.lock().unwrap() = state.clone();
    save_state_file(&rt.state_file, &state)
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
fn list_desktop_entries(rt: State<'_, Arc<SharedRuntime>>) -> Vec<DesktopEntry> {
    scan_desktop_entries(&rt.icon_cache_dir)
}

#[tauri::command]
fn import_paths(rt: State<'_, Arc<SharedRuntime>>, paths: Vec<String>) -> Vec<FolderItem> {
    build_items_from_paths(&rt.icon_cache_dir, &paths)
}

#[tauri::command]
async fn pick_files(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) -> Result<Vec<FolderItem>, String> {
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
    let paths = rx.recv().unwrap_or_default();
    Ok(build_items_from_paths(&rt.icon_cache_dir, &paths))
}

#[tauri::command]
fn launch_item(target_path: String) -> LaunchResult {
    match win32::open_path(&target_path) {
        Ok(()) => LaunchResult { ok: true, error: None },
        Err(e) => LaunchResult { ok: false, error: Some(e) },
    }
}

#[tauri::command]
fn open_item_location(target_path: String) {
    win32::show_in_folder(&target_path);
}

#[tauri::command]
fn update_hit_rects(rt: State<'_, Arc<SharedRuntime>>, rects: Vec<Rect>) {
    *rt.hit_rects.lock().unwrap() = rects;
}

#[tauri::command]
fn set_modal_active(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>, active: bool) {
    rt.modal_active.store(active, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(hwnd) = win.hwnd() {
            let hwnd_val = hwnd.0 as isize;
            if active {
                let _ = win.set_ignore_cursor_events(false);
                let _ = win.set_focusable(true);
                win32::bring_top(hwnd_val);
                let _ = win.set_focus();
            } else {
                let _ = win.set_focusable(false);
                let rt_clone = Arc::clone(&rt);
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(260));
                    if !rt_clone.modal_active.load(Ordering::SeqCst) {
                        win32::pin_bottom(hwnd_val);
                    }
                });
            }
        }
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
fn set_context_menu_registered(enabled: bool) -> bool {
    win32::set_context_menu_registered(enabled)
}

#[tauri::command]
fn quit_app(app: AppHandle, rt: State<'_, Arc<SharedRuntime>>) {
    if rt.did_hide_icons.load(Ordering::SeqCst) {
        win32::set_desktop_icons_visible(true);
    }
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
    let data_dir = get_data_dir();
    let icon_cache_dir = data_dir.join("icons");
    let state_file = data_dir.join("state.json");
    let _ = fs::create_dir_all(&icon_cache_dir);

    let rt = Arc::new(SharedRuntime {
        icon_cache_dir: icon_cache_dir.clone(),
        state_file: state_file.clone(),
        app_state: Mutex::new(AppStateData {
            folders: Vec::new(),
            settings: AppSettings::default(),
        }),
        wallpaper_path: Mutex::new(win32::get_wallpaper_path()),
        hit_rects: Mutex::new(Vec::new()),
        modal_active: AtomicBool::new(false),
        did_hide_icons: AtomicBool::new(false),
        work_origin_phys: Mutex::new((0, 0)),
        scale_factor: Mutex::new(1.0),
    });

    let rt_proto = Arc::clone(&rt);
    let rt_setup = Arc::clone(&rt);
    let rt_single = Arc::clone(&rt);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(move |app, argv, _cwd| {
            if let Some(arg) = argv.iter().find(|a| a.starts_with("--action=")) {
                let act = &arg["--action=".len()..];
                let scale = *rt_single.scale_factor.lock().unwrap();
                let (ox, oy) = *rt_single.work_origin_phys.lock().unwrap();
                let payload = win32::get_cursor_pos().map(|(cx, cy)| {
                    serde_json::json!({
                        "x": (cx - ox) as f64 / scale,
                        "y": (cy - oy) as f64 / scale,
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
                    let full = rt_proto.icon_cache_dir.join(fname);
                    if let Ok(bytes) = fs::read(full) {
                        return Response::builder()
                            .status(200)
                            .header("Content-Type", "image/png")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap();
                    }
                }
                return Response::builder().status(404).body(Vec::new()).unwrap();
            }

            if uri.contains("/wallpaper/") {
                let wp_opt = rt_proto.wallpaper_path.lock().unwrap().clone();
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
                            .header("Cache-Control", "no-store")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap();
                    }
                }
                return Response::builder().status(404).body(Vec::new()).unwrap();
            }

            Response::builder().status(400).body(Vec::new()).unwrap()
        })
        .manage(rt)
        .invoke_handler(tauri::generate_handler![
            get_state,
            save_state,
            get_wallpaper,
            refresh_wallpaper,
            list_desktop_entries,
            import_paths,
            pick_files,
            launch_item,
            open_item_location,
            update_hit_rects,
            set_modal_active,
            get_desktop_icons_visible,
            set_desktop_icons_visible,
            get_context_menu_registered,
            set_context_menu_registered,
            quit_app,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let (_sw, _sh, wx, wy, ww, wh, scale) = get_primary_metrics(&handle);
            *rt_setup.scale_factor.lock().unwrap() = scale;
            *rt_setup.work_origin_phys.lock().unwrap() =
                ((wx * scale).round() as i32, (wy * scale).round() as i32);

            let initial_state = load_or_init_state(
                &rt_setup.state_file,
                &rt_setup.icon_cache_dir,
                ww,
                wh,
            );
            *rt_setup.app_state.lock().unwrap() = initial_state;

            if let Some(win) = app.get_webview_window("main") {
                let phys_x = (wx * scale).round() as i32;
                let phys_y = (wy * scale).round() as i32;
                let phys_w = (ww * scale).round() as u32;
                let phys_h = (wh * scale).round() as u32;
                let _ = win.set_position(PhysicalPosition::new(phys_x, phys_y));
                let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
                let _ = win.set_ignore_cursor_events(true);
                let _ = win.set_focusable(false);
                let _ = win.show();
                if let Ok(hwnd) = win.hwnd() {
                    win32::attach_owner_to_desktop(hwnd.0 as isize);
                }

                // Forward native Windows file drag-and-drop paths + DIP position to React
                let drop_handle = handle.clone();
                let drop_rt = Arc::clone(&rt_setup);
                win.on_window_event(move |event| {
                    if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) = event {
                        let scale = *drop_rt.scale_factor.lock().unwrap();
                        let str_paths: Vec<String> = paths
                            .iter()
                            .map(|p| p.to_string_lossy().to_string())
                            .collect();
                        if !str_paths.is_empty() {
                            let _ = drop_handle.emit(
                                "aura://file-drop",
                                FileDropPayload {
                                    paths: str_paths,
                                    x: position.x / scale,
                                    y: position.y / scale,
                                },
                            );
                        }
                    }
                });

                // 25ms ultra-light native cursor hit-test loop (100% click-through on empty desktop!)
                let poll_win = win.clone();
                let poll_rt = Arc::clone(&rt_setup);
                std::thread::spawn(move || {
                    let mut currently_ignoring = true;
                    loop {
                        std::thread::sleep(Duration::from_millis(25));
                        if poll_rt.modal_active.load(Ordering::SeqCst) {
                            if currently_ignoring {
                                currently_ignoring = false;
                                let _ = poll_win.set_ignore_cursor_events(false);
                            }
                            continue;
                        }

                        if let Some((cx, cy)) = win32::get_cursor_pos() {
                            let scale = *poll_rt.scale_factor.lock().unwrap();
                            let (ox, oy) = *poll_rt.work_origin_phys.lock().unwrap();
                            let lx = (cx - ox) as f64 / scale;
                            let ly = (cy - oy) as f64 / scale;
                            let pad = 6.0;
                            let rects = poll_rt.hit_rects.lock().unwrap();
                            let over = rects.iter().any(|r| {
                                lx >= r.x - pad
                                    && lx <= r.x + r.width + pad
                                    && ly >= r.y - pad
                                    && ly <= r.y + r.height + pad
                            });
                            drop(rects);

                            if over && currently_ignoring {
                                currently_ignoring = false;
                                let _ = poll_win.set_ignore_cursor_events(false);
                            } else if !over && !currently_ignoring {
                                currently_ignoring = true;
                                let _ = poll_win.set_ignore_cursor_events(true);
                            }
                        }
                    }
                });
            }

            // Build native Windows system tray menu
            let m_new_large = MenuItem::with_id(app, "new-large", "新建大文件夹 (2×2)", true, None::<&str>)?;
            let m_new_small = MenuItem::with_id(app, "new-small", "新建小文件夹 (1×1)", true, None::<&str>)?;
            let m_sep1 = PredefinedMenuItem::separator(app)?;
            let m_hyper = MenuItem::with_id(app, "mode-hyperos", "展开风格：全屏高斯模糊 (仿澎湃OS)", true, None::<&str>)?;
            let m_bubble = MenuItem::with_id(app, "mode-bubble", "展开风格：圆角毛玻璃气泡", true, None::<&str>)?;
            let m_sep2 = PredefinedMenuItem::separator(app)?;
            let m_toggle_icons = MenuItem::with_id(app, "toggle-icons", "切换纯净桌面（显隐系统图标）", true, None::<&str>)?;
            let m_refresh_wp = MenuItem::with_id(app, "refresh-wp", "刷新壁纸毛玻璃", true, None::<&str>)?;
            let m_settings = MenuItem::with_id(app, "open-settings", "外观与动效设置...", true, None::<&str>)?;
            let m_sep3 = PredefinedMenuItem::separator(app)?;
            let m_quit = MenuItem::with_id(app, "quit", "退出 AuraFolders", true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                app,
                &[
                    &m_new_large,
                    &m_new_small,
                    &m_sep1,
                    &m_hyper,
                    &m_bubble,
                    &m_sep2,
                    &m_toggle_icons,
                    &m_refresh_wp,
                    &m_settings,
                    &m_sep3,
                    &m_quit,
                ],
            )?;

            let tray_rt = Arc::clone(&rt_setup);
            TrayIconBuilder::new()
                .icon(create_tray_rgba_icon())
                .tooltip("AuraFolders (Tauri 原生轻量版)")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        emit_tray_action(tray.app_handle(), "open-settings", None);
                    } else if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        emit_tray_action(tray.app_handle(), "open-settings", None);
                    }
                })
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "new-large" => emit_tray_action(app, "new-large", None),
                    "new-small" => emit_tray_action(app, "new-small", None),
                    "mode-hyperos" => emit_tray_action(
                        app,
                        "set-expand-mode",
                        Some(serde_json::Value::String("hyperos".into())),
                    ),
                    "mode-bubble" => emit_tray_action(
                        app,
                        "set-expand-mode",
                        Some(serde_json::Value::String("bubble".into())),
                    ),
                    "toggle-icons" => {
                        let visible = win32::get_desktop_icons_visible();
                        let next = !visible;
                        if win32::set_desktop_icons_visible(next) {
                            tray_rt.did_hide_icons.store(!next, Ordering::SeqCst);
                        }
                    }
                    "refresh-wp" => {
                        let info = compute_wallpaper_info(app, &tray_rt);
                        let _ = app.emit("aura://wallpaper-changed", info);
                    }
                    "open-settings" => emit_tray_action(app, "open-settings", None),
                    "quit" => {
                        if tray_rt.did_hide_icons.load(Ordering::SeqCst) {
                            win32::set_desktop_icons_visible(true);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running AuraFolders");
}
