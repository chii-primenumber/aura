#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod payload;
mod win_ops;

use payload::PayloadArchive;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::http::Response;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExistingInstallInfo {
    dir: String,
    version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExistingPreferences {
    create_desktop_shortcut: bool,
    create_start_menu_shortcut: bool,
    launch_at_login: bool,
    register_context_menu: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallerEnv {
    version: String,
    mode: String,
    default_dir: String,
    existing_install: Option<ExistingInstallInfo>,
    existing_preferences: Option<ExistingPreferences>,
    app_data_dir: String,
    payload_bytes: u64,
    payload_files: Vec<String>,
    system_dark: bool,
    wallpaper_url: Option<String>,
    aura_running: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DirInspectResult {
    valid: bool,
    normalized: String,
    free_bytes: Option<u64>,
    writable: bool,
    has_existing_files: bool,
    error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallOptions {
    target_dir: String,
    create_desktop_shortcut: bool,
    create_start_menu_shortcut: bool,
    launch_at_login: bool,
    register_context_menu: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallResult {
    target_dir: String,
    exe_path: String,
    msix_registered: bool,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UninstallOptions {
    target_dir: String,
    remove_user_data: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UninstallResult {
    removed_dir: String,
    removed_user_data: bool,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEventPayload {
    stage_id: String,
    stage_label: String,
    percent: f64,
    detail: String,
}

struct InstallerState {
    uninstall_flag: bool,
    wallpaper_path: Mutex<Option<String>>,
    wallpaper_rev: AtomicU64,
    pending_self_cleanup: Mutex<Option<(PathBuf, PathBuf)>>,
}

fn resolve_window_wallpaper_path(win: &WebviewWindow) -> Option<String> {
    if let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) {
        if size.width > 0 && size.height > 0 {
            if let Some(p) = win_ops::get_wallpaper_for_rect(
                pos.x,
                pos.y,
                size.width as i32,
                size.height as i32,
            ) {
                return Some(p);
            }
        }
    }
    if let Ok(Some(mon)) = win.current_monitor() {
        let pos = mon.position();
        let size = mon.size();
        if let Some(p) = win_ops::get_wallpaper_for_rect(
            pos.x,
            pos.y,
            size.width as i32,
            size.height as i32,
        ) {
            return Some(p);
        }
    }
    win_ops::get_primary_wallpaper_path()
}

fn sync_window_wallpaper_url(win: &WebviewWindow, state: &InstallerState) -> Option<String> {
    let next_path = resolve_window_wallpaper_path(win);
    let mut guard = state.wallpaper_path.lock().unwrap();
    let changed = *guard != next_path;
    if changed {
        *guard = next_path.clone();
        state.wallpaper_rev.fetch_add(1, Ordering::Relaxed);
    }
    let rev = state.wallpaper_rev.load(Ordering::Relaxed);
    guard
        .as_ref()
        .map(|_| format!("http://aura-setup-media.localhost/wallpaper?v={rev}"))
}

fn emit_progress(app: &AppHandle, stage_id: &str, stage_label: &str, percent: f64, detail: &str) {
    let _ = app.emit(
        "installer-progress",
        ProgressEventPayload {
            stage_id: stage_id.into(),
            stage_label: stage_label.into(),
            percent,
            detail: detail.into(),
        },
    );
}

#[tauri::command]
fn get_installer_env(
    win: WebviewWindow,
    state: State<'_, Arc<InstallerState>>,
) -> Result<InstallerEnv, String> {
    let archive = PayloadArchive::open()?;
    let default_dir = win_ops::default_install_dir();
    let existing = win_ops::detect_existing_install().or_else(|| {
        if state.uninstall_flag {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| (d.to_path_buf(), None)))
        } else {
            None
        }
    });

    let mode = if state.uninstall_flag {
        "uninstall"
    } else if existing.is_some() {
        "upgrade"
    } else {
        "install"
    };

    let wallpaper_url = sync_window_wallpaper_url(&win, &state);
    let existing_preferences = existing.as_ref().map(|_| ExistingPreferences {
        create_desktop_shortcut: win_ops::has_desktop_shortcut(),
        create_start_menu_shortcut: win_ops::has_start_menu_shortcut(),
        launch_at_login: win_ops::has_launch_at_login(),
        register_context_menu: win_ops::has_context_menu(),
    });

    Ok(InstallerEnv {
        version: archive.manifest.version.clone(),
        mode: mode.into(),
        default_dir: default_dir.to_string_lossy().into_owned(),
        existing_install: existing.map(|(dir, version)| ExistingInstallInfo {
            dir: dir.to_string_lossy().into_owned(),
            version,
        }),
        existing_preferences,
        app_data_dir: win_ops::app_data_dir().to_string_lossy().into_owned(),
        payload_bytes: archive.total_raw_bytes(),
        payload_files: archive
            .manifest
            .files
            .iter()
            .map(|f| f.name.clone())
            .collect(),
        system_dark: win_ops::is_system_dark(),
        wallpaper_url,
        aura_running: win_ops::is_aura_running(),
    })
}

#[tauri::command]
fn get_current_wallpaper(
    win: WebviewWindow,
    state: State<'_, Arc<InstallerState>>,
) -> Option<String> {
    sync_window_wallpaper_url(&win, &state)
}

#[tauri::command]
fn inspect_install_dir(path: String) -> DirInspectResult {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return DirInspectResult {
            valid: false,
            normalized: String::new(),
            free_bytes: None,
            writable: false,
            has_existing_files: false,
            error: Some("请输入安装目录".into()),
        };
    }

    let p = PathBuf::from(trimmed);
    if !p.is_absolute() {
        return DirInspectResult {
            valid: false,
            normalized: trimmed.into(),
            free_bytes: None,
            writable: false,
            has_existing_files: false,
            error: Some("请输入完整的绝对路径（例如 C:\\Users\\...\\Aura）".into()),
        };
    }

    let free_bytes = win_ops::get_free_disk_bytes(&p);
    let writable = win_ops::check_dir_writable(&p);
    let has_existing_files = p.join("Aura.exe").is_file();

    let error = if free_bytes.is_none() {
        Some("目标驱动器不存在或无法访问".into())
    } else if !writable {
        Some("当前用户对该目录没有写入权限，请选择用户目录或有权限的位置".into())
    } else {
        None
    };

    DirInspectResult {
        valid: error.is_none(),
        normalized: p.to_string_lossy().into_owned(),
        free_bytes,
        writable,
        has_existing_files,
        error,
    }
}

#[tauri::command]
async fn pick_install_dir(app: AppHandle, initial_dir: String) -> Option<String> {
    let mut builder = app.dialog().file().set_title("选择 Aura 安装目录");
    let init = PathBuf::from(initial_dir.trim());
    let mut probe = init;
    while !probe.exists() {
        if !probe.pop() {
            break;
        }
    }
    if probe.is_dir() {
        builder = builder.set_directory(probe);
    }

    let picked = builder.blocking_pick_folder()?;
    let path_str = picked.to_string();
    let pb = PathBuf::from(&path_str);
    // Append \Aura if user selected a general parent folder like D:\Apps
    let final_path = match pb.file_name().and_then(|n| n.to_str()) {
        Some(name) if name.eq_ignore_ascii_case("aura") => pb,
        _ => pb.join("Aura"),
    };
    Some(final_path.to_string_lossy().into_owned())
}

fn perform_install(app: Option<&AppHandle>, options: &InstallOptions) -> Result<InstallResult, String> {
    let target_dir = PathBuf::from(options.target_dir.trim());
    if !target_dir.is_absolute() {
        return Err("无效的安装目录".into());
    }

    if let Some(a) = app {
        emit_progress(a, "prepare", "检查运行状态", 8.0, "检查运行中的 Aura.exe");
    }
    win_ops::stop_running_aura()?;

    if let Some(a) = app {
        emit_progress(a, "prepare", "检查运行状态", 16.0, "准备目标目录");
    }
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("无法创建安装目录 {}: {e}", target_dir.display()))?;

    let archive = PayloadArchive::open()?;
    let version = archive.manifest.version.clone();
    let total_kb = ((archive.total_raw_bytes() + 1023) / 1024) as u32;

    if let Some(a) = app {
        emit_progress(a, "extract", "解压程序文件", 18.0, "Aura.exe");
    }
    archive.extract_all(&target_dir, |file_name, written, total| {
        if let Some(a) = app {
            let ratio = (written as f64 / total.max(1) as f64).clamp(0.0, 1.0);
            let pct = 18.0 + ratio * 58.0;
            emit_progress(a, "extract", "解压程序文件", pct, file_name);
        }
    })?;

    // Copy self as AuraUninstall.exe so Windows Settings -> Installed Apps can invoke Material 3 uninstall UI.
    let uninstaller_path = target_dir.join("AuraUninstall.exe");
    let mut warnings = Vec::new();
    if let Ok(current_exe) = std::env::current_exe() {
        let same_file = fs::canonicalize(&current_exe)
            .ok()
            .zip(fs::canonicalize(&uninstaller_path).ok())
            .map(|(a, b)| a == b)
            .unwrap_or(false);
        if !same_file {
            let tmp_uninst = target_dir.join("AuraUninstall.exe.tmp");
            match fs::copy(&current_exe, &tmp_uninst) {
                Ok(_) => {
                    if let Err(e) = payload::replace_file_safely(&tmp_uninst, &uninstaller_path) {
                        warnings.push(format!("未能更新卸载程序副本: {e}"));
                    }
                }
                Err(e) => {
                    let _ = fs::remove_file(&tmp_uninst);
                    warnings.push(format!("未能写入卸载程序副本: {e}"));
                }
            }
        }
    }

    let exe_path = target_dir.join("Aura.exe");

    if let Some(a) = app {
        emit_progress(a, "integrate", "注册系统集成", 82.0, "创建快捷方式与启动项");
    }

    if let Some(desk) = win_ops::desktop_dir() {
        let lnk = desk.join("Aura.lnk");
        if options.create_desktop_shortcut {
            if let Err(e) = win_ops::create_shortcut(&lnk, &exe_path) {
                warnings.push(e);
            }
        } else {
            win_ops::remove_shortcut(&lnk);
        }
    }

    if let Some(sm) = win_ops::start_menu_programs_dir() {
        let lnk = sm.join("Aura.lnk");
        if options.create_start_menu_shortcut {
            if let Err(e) = win_ops::create_shortcut(&lnk, &exe_path) {
                warnings.push(e);
            }
        } else {
            win_ops::remove_shortcut(&lnk);
        }
    }

    win_ops::set_launch_at_login(options.launch_at_login, &exe_path);

    if let Some(a) = app {
        emit_progress(a, "integrate", "注册系统集成", 90.0, "配置桌面右键菜单");
    }
    let msix_registered =
        win_ops::set_context_menu(options.register_context_menu, &target_dir, &exe_path);

    if let Some(a) = app {
        emit_progress(a, "finish", "完成配置", 96.0, "注册 Windows 应用信息");
    }
    let uninstall_kb = fs::metadata(&uninstaller_path)
        .map(|m| ((m.len() + 1023) / 1024) as u32)
        .unwrap_or(0);
    win_ops::write_uninstall_entry(
        &version,
        &target_dir,
        &exe_path,
        &uninstaller_path,
        total_kb.saturating_add(uninstall_kb),
    );

    if let Some(a) = app {
        emit_progress(a, "finish", "完成配置", 100.0, "安装就绪");
    }

    Ok(InstallResult {
        target_dir: target_dir.to_string_lossy().into_owned(),
        exe_path: exe_path.to_string_lossy().into_owned(),
        msix_registered,
        warnings,
    })
}

#[tauri::command]
async fn start_install(app: AppHandle, options: InstallOptions) -> Result<InstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || perform_install(Some(&app), &options))
        .await
        .map_err(|e| format!("安装任务异常中断: {e}"))?
}

fn perform_uninstall(
    app: Option<&AppHandle>,
    options: &UninstallOptions,
) -> Result<(UninstallResult, Option<(PathBuf, PathBuf)>), String> {
    let target_dir = PathBuf::from(options.target_dir.trim());
    let mut warnings = Vec::new();

    if let Some(a) = app {
        emit_progress(a, "stop", "停止运行进程", 18.0, "Aura.exe");
    }
    win_ops::stop_running_aura()?;

    if let Some(a) = app {
        emit_progress(a, "unregister", "移除系统集成", 48.0, "启动项、右键菜单与快捷方式");
    }
    let exe_path = target_dir.join("Aura.exe");
    win_ops::set_launch_at_login(false, &exe_path);
    win_ops::set_context_menu(false, &target_dir, &exe_path);
    win_ops::remove_msix_context_menu();
    if let Some(desk) = win_ops::desktop_dir() {
        win_ops::remove_shortcut(&desk.join("Aura.lnk"));
    }
    if let Some(sm) = win_ops::start_menu_programs_dir() {
        win_ops::remove_shortcut(&sm.join("Aura.lnk"));
    }
    win_ops::remove_uninstall_entry();

    if let Some(a) = app {
        emit_progress(a, "cleanup", "清理程序文件", 78.0, &options.target_dir);
    }

    for fname in [
        "Aura.exe",
        "AuraFoldersMenu.dll",
        "AuraFoldersMenu.msix",
        "AuraFoldersMenu.cer",
    ] {
        let p = target_dir.join(fname);
        if p.is_file() {
            if let Err(e) = fs::remove_file(&p) {
                warnings.push(format!("未能删除 {}: {e}", p.display()));
            }
        }
    }

    if options.remove_user_data {
        let data_dir = win_ops::app_data_dir();
        if data_dir.exists() {
            if let Err(e) = fs::remove_dir_all(&data_dir) {
                warnings.push(format!("未能删除用户数据目录: {e}"));
            }
        }
    }

    let mut pending_self = None;
    let current_exe = std::env::current_exe().ok();
    let self_in_target = current_exe
        .as_ref()
        .and_then(|exe| {
            let exe_can = fs::canonicalize(exe).ok()?;
            let dir_can = fs::canonicalize(&target_dir).ok()?;
            if exe_can.starts_with(&dir_can) {
                Some(exe_can)
            } else {
                None
            }
        });

    if let Some(self_exe) = self_in_target {
        pending_self = Some((self_exe, target_dir.clone()));
    } else {
        let uninst = target_dir.join("AuraUninstall.exe");
        if uninst.is_file() {
            let _ = fs::remove_file(&uninst);
        }
        if target_dir.is_dir() {
            let _ = fs::remove_dir(&target_dir);
        }
    }

    if let Some(a) = app {
        emit_progress(a, "cleanup", "清理程序文件", 100.0, "清理完成");
    }

    Ok((
        UninstallResult {
            removed_dir: target_dir.to_string_lossy().into_owned(),
            removed_user_data: options.remove_user_data,
            warnings,
        },
        pending_self,
    ))
}

#[tauri::command]
async fn start_uninstall(
    app: AppHandle,
    state: State<'_, Arc<InstallerState>>,
    options: UninstallOptions,
) -> Result<UninstallResult, String> {
    let state_clone = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (res, pending) = perform_uninstall(Some(&app), &options)?;
        if let Some(pair) = pending {
            *state_clone.pending_self_cleanup.lock().unwrap() = Some(pair);
        }
        Ok(res)
    })
    .await
    .map_err(|e| format!("卸载任务异常中断: {e}"))?
}

#[tauri::command]
fn launch_aura(exe_path: String) -> Result<(), String> {
    win_ops::launch_aura_normal_integrity(Path::new(&exe_path))
}

#[tauri::command]
fn open_folder(dir: String) -> Result<(), String> {
    win_ops::open_folder_in_explorer(Path::new(&dir))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let uninstall_flag = args.iter().any(|a| a.eq_ignore_ascii_case("--uninstall"));
    let quiet_flag = args.iter().any(|a| a.eq_ignore_ascii_case("--quiet"));

    // Support silent uninstall for automation / Windows QuietUninstallString.
    if uninstall_flag && quiet_flag {
        let target_dir = win_ops::detect_existing_install()
            .map(|(d, _)| d)
            .or_else(|| {
                std::env::current_exe()
                    .ok()
                    .and_then(|p| p.parent().map(|d| d.to_path_buf()))
            })
            .unwrap_or_else(win_ops::default_install_dir);

        match perform_uninstall(
            None,
            &UninstallOptions {
                target_dir: target_dir.to_string_lossy().into_owned(),
                remove_user_data: false,
            },
        ) {
            Ok((_, pending)) => {
                if let Some((self_exe, dir)) = pending {
                    win_ops::schedule_self_cleanup(&self_exe, &dir);
                }
                std::process::exit(0);
            }
            Err(_) => std::process::exit(1),
        }
    }

    let wallpaper_path = win_ops::get_primary_wallpaper_path();
    let state = Arc::new(InstallerState {
        uninstall_flag,
        wallpaper_path: Mutex::new(wallpaper_path),
        wallpaper_rev: AtomicU64::new(1),
        pending_self_cleanup: Mutex::new(None),
    });

    let state_proto = state.clone();
    let state_setup = state.clone();
    let state_exit = state.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .register_uri_scheme_protocol("aura-setup-media", move |_ctx, request| {
            let path = request.uri().path();
            if path.contains("wallpaper") {
                let wp_opt = state_proto.wallpaper_path.lock().unwrap().clone();
                if let Some(ref wp) = wp_opt {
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
            }
            Response::builder().status(404).body(Vec::new()).unwrap()
        })
        .setup(move |app| {
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(hwnd) = win.hwnd() {
                    win_ops::apply_rounded_corners(hwnd.0 as isize);
                }
                let _ = win.center();
                let _ = sync_window_wallpaper_url(&win, &state_setup);
                let _ = win.show();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_installer_env,
            get_current_wallpaper,
            inspect_install_dir,
            pick_install_dir,
            start_install,
            start_uninstall,
            launch_aura,
            open_folder,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Aura Installer");

    app.run(move |_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some((self_exe, dir)) = state_exit.pending_self_cleanup.lock().unwrap().take() {
                win_ops::schedule_self_cleanup(&self_exe, &dir);
            }
        }
    });
}
