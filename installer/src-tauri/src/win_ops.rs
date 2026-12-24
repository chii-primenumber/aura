#![cfg(windows)]

use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;
use windows::core::{Interface, HSTRING, PCWSTR};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
};
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, MoveFileExW, MOVEFILE_DELAY_UNTIL_REBOOT,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile, CLSCTX_ALL,
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
};
use windows::Win32::UI::Shell::{
    DesktopWallpaper, IDesktopWallpaper, IShellLinkW, SHChangeNotify, ShellLink,
    SHCNE_ASSOCCHANGED, SHCNE_CREATE, SHCNE_DELETE, SHCNF_FLUSHNOWAIT, SHCNF_IDLIST, SHCNF_PATHW,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const UNINSTALL_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Aura";
const RUN_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const CONTEXT_MENU_REG_KEY: &str = r"HKCU\Software\Classes\Directory\Background\shell\AuraFolders";

pub fn apply_rounded_corners(raw_hwnd: isize) {
    unsafe {
        let hwnd = HWND(raw_hwnd as *mut _);
        let pref = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&pref as *const _) as *const _,
            std::mem::size_of_val(&pref) as u32,
        );
    }
}

pub fn is_system_dark() -> bool {
    let mut light = 1u32;
    let mut size = 4u32;
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            &HSTRING::from(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
            &HSTRING::from("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut light as *mut u32).cast()),
            Some(&mut size),
        )
        .is_ok()
            && light == 0
    }
}

fn reg_read_sz(subkey: &str, value_name: &str) -> Option<String> {
    let mut buf = vec![0u16; 16384];
    let mut bytes = (buf.len() * 2) as u32;
    unsafe {
        if RegGetValueW(
            HKEY_CURRENT_USER,
            &HSTRING::from(subkey),
            &HSTRING::from(value_name),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
        .is_ok()
        {
            let len = (bytes as usize / 2).saturating_sub(1);
            let s = String::from_utf16_lossy(&buf[..len]);
            if !s.is_empty() {
                return Some(s);
            }
        }
    }
    None
}

pub fn get_wallpaper_for_rect(mon_x: i32, mon_y: i32, mon_w: i32, mon_h: i32) -> Option<String> {
    let mut best_path: Option<String> = None;

    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();

        if let Ok(dw) = CoCreateInstance::<_, IDesktopWallpaper>(&DesktopWallpaper, None, CLSCTX_ALL)
        {
            if let Ok(count) = dw.GetMonitorDevicePathCount() {
                let mut best_overlap: i64 = -1;
                let target_r = RECT {
                    left: mon_x,
                    top: mon_y,
                    right: mon_x.saturating_add(mon_w),
                    bottom: mon_y.saturating_add(mon_h),
                };

                for idx in 0..count {
                    let Ok(id) = dw.GetMonitorDevicePathAt(idx) else {
                        continue;
                    };
                    let rect_res = dw.GetMonitorRECT(PCWSTR(id.0));
                    let wp_res = dw.GetWallpaper(PCWSTR(id.0));
                    CoTaskMemFree(Some(id.0 as *const _));

                    let Ok(wp_ptr) = wp_res else {
                        continue;
                    };
                    let wp_str = wp_ptr.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(wp_ptr.0 as *const _));
                    if wp_str.is_empty() || !Path::new(&wp_str).is_file() {
                        continue;
                    }

                    let overlap = if let Ok(r) = rect_res {
                        let ox = (r.right.min(target_r.right) - r.left.max(target_r.left)).max(0) as i64;
                        let oy = (r.bottom.min(target_r.bottom) - r.top.max(target_r.top)).max(0) as i64;
                        ox * oy
                    } else {
                        0
                    };

                    if overlap > best_overlap {
                        best_overlap = overlap;
                        best_path = Some(wp_str);
                    }
                }
            }
        }
        if did_init {
            CoUninitialize();
        }
    }

    if best_path.is_some() {
        return best_path;
    }

    if let Some(p) = reg_read_sz(r"Control Panel\Desktop", "WallPaper") {
        if Path::new(&p).is_file() {
            return Some(p);
        }
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let tc = Path::new(&appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Themes")
            .join("TranscodedWallpaper");
        if tc.is_file() {
            return Some(tc.to_string_lossy().into_owned());
        }
    }
    None
}

pub fn get_primary_wallpaper_path() -> Option<String> {
    // Primary monitor in Windows virtual screen coordinates always contains (0, 0).
    get_wallpaper_for_rect(0, 0, 1, 1)
}

pub fn default_install_dir() -> PathBuf {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local).join("Programs").join("Aura");
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile)
            .join("AppData")
            .join("Local")
            .join("Programs")
            .join("Aura");
    }
    PathBuf::from(r"C:\Aura")
}

pub fn app_data_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("Aura");
    }
    PathBuf::from(r"C:\Aura\Data")
}

pub fn desktop_dir() -> Option<PathBuf> {
    std::env::var("USERPROFILE")
        .ok()
        .map(|p| PathBuf::from(p).join("Desktop"))
}

pub fn start_menu_programs_dir() -> Option<PathBuf> {
    std::env::var("APPDATA").ok().map(|p| {
        PathBuf::from(p)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
    })
}

pub fn detect_existing_install() -> Option<(PathBuf, Option<String>)> {
    if let Some(loc) = reg_read_sz(
        r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Aura",
        "InstallLocation",
    ) {
        let dir = PathBuf::from(loc.trim());
        if dir.join("Aura.exe").is_file() {
            let ver = reg_read_sz(
                r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Aura",
                "DisplayVersion",
            );
            return Some((dir, ver));
        }
    }

    let def = default_install_dir();
    if def.join("Aura.exe").is_file() {
        return Some((def, None));
    }

    None
}

pub fn get_free_disk_bytes(target: &Path) -> Option<u64> {
    let mut probe = target.to_path_buf();
    while !probe.exists() {
        if !probe.pop() {
            return None;
        }
    }
    let mut free_caller = 0u64;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            &HSTRING::from(probe.to_string_lossy().as_ref()),
            Some(&mut free_caller),
            None,
            None,
        )
        .is_ok()
    };
    if ok {
        Some(free_caller)
    } else {
        None
    }
}

pub fn check_dir_writable(target: &Path) -> bool {
    let mut probe = target.to_path_buf();
    while !probe.exists() {
        if !probe.pop() {
            return false;
        }
    }
    if !probe.is_dir() {
        return false;
    }
    let test_file = probe.join(format!(".aura_setup_write_test_{}", std::process::id()));
    match fs::File::create(&test_file) {
        Ok(_) => {
            let _ = fs::remove_file(&test_file);
            true
        }
        Err(_) => false,
    }
}

pub fn schedule_delete_on_reboot(path: &Path) {
    let h = HSTRING::from(path.to_string_lossy().as_ref());
    unsafe {
        let _ = MoveFileExW(&h, PCWSTR::null(), MOVEFILE_DELAY_UNTIL_REBOOT);
    }
}

pub fn has_launch_at_login() -> bool {
    run_reg(&["query", RUN_REG_KEY, "/v", "Aura"])
}

pub fn has_context_menu() -> bool {
    run_reg(&["query", CONTEXT_MENU_REG_KEY])
}

pub fn has_desktop_shortcut() -> bool {
    desktop_dir()
        .map(|d| d.join("Aura.lnk").is_file())
        .unwrap_or(false)
}

pub fn has_start_menu_shortcut() -> bool {
    start_menu_programs_dir()
        .map(|d| d.join("Aura.lnk").is_file())
        .unwrap_or(false)
}

pub fn is_aura_running() -> bool {
    Command::new("tasklist.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/FI", "IMAGENAME eq Aura.exe", "/NH"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains("aura.exe"))
        .unwrap_or(false)
}

pub fn stop_running_aura() -> Result<(), String> {
    if !is_aura_running() {
        return Ok(());
    }
    // Attempt gentle stop first, then force stop if still alive.
    let _ = Command::new("taskkill.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/IM", "Aura.exe"])
        .status();

    for _ in 0..10 {
        if !is_aura_running() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(120));
    }

    let _ = Command::new("taskkill.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/F", "/IM", "Aura.exe"])
        .status();

    for _ in 0..15 {
        if !is_aura_running() {
            thread::sleep(Duration::from_millis(180));
            return Ok(());
        }
        thread::sleep(Duration::from_millis(140));
    }

    Err("无法关闭正在运行的 Aura.exe，请先从系统托盘退出 Aura 后重试".into())
}

fn run_reg(args: &[&str]) -> bool {
    Command::new("reg.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(args)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn notify_shell() {
    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
}

fn notify_shell_item(event: windows::Win32::UI::Shell::SHCNE_ID, path: &Path) {
    let h = HSTRING::from(path.to_string_lossy().as_ref());
    unsafe {
        SHChangeNotify(
            event,
            SHCNF_PATHW | SHCNF_FLUSHNOWAIT,
            Some(h.as_ptr().cast()),
            None,
        );
    }
}

pub fn create_shortcut(lnk_path: &Path, exe_path: &Path) -> Result<(), String> {
    if let Some(parent) = lnk_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        let res: windows::core::Result<()> = (|| {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            let exe_str = exe_path.to_string_lossy();
            link.SetPath(&HSTRING::from(exe_str.as_ref()))?;
            if let Some(parent) = exe_path.parent() {
                link.SetWorkingDirectory(&HSTRING::from(parent.to_string_lossy().as_ref()))?;
            }
            link.SetDescription(&HSTRING::from("Aura"))?;
            link.SetIconLocation(&HSTRING::from(exe_str.as_ref()), 0)?;
            let persist: IPersistFile = link.cast()?;
            persist.Save(&HSTRING::from(lnk_path.to_string_lossy().as_ref()), true)?;
            Ok(())
        })();
        if did_init {
            CoUninitialize();
        }
        res.map_err(|e| format!("创建快捷方式失败: {e}"))?;
    }
    notify_shell_item(SHCNE_CREATE, lnk_path);
    Ok(())
}

pub fn remove_shortcut(lnk_path: &Path) {
    if lnk_path.is_file() && fs::remove_file(lnk_path).is_ok() {
        notify_shell_item(SHCNE_DELETE, lnk_path);
    }
}

pub fn set_launch_at_login(enabled: bool, exe_path: &Path) {
    let _ = run_reg(&["delete", RUN_REG_KEY, "/v", "AuraFolders", "/f"]);
    let _ = run_reg(&["delete", RUN_REG_KEY, "/v", "Akane", "/f"]);
    if !enabled {
        let _ = run_reg(&["delete", RUN_REG_KEY, "/v", "Aura", "/f"]);
        return;
    }
    let val = format!("\"{}\"", exe_path.to_string_lossy());
    let _ = run_reg(&[
        "add",
        RUN_REG_KEY,
        "/v",
        "Aura",
        "/t",
        "REG_SZ",
        "/d",
        &val,
        "/f",
    ]);
}

pub fn has_msix_context_menu() -> bool {
    Command::new("reg.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "query",
            r"HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages",
            "/f",
            "AuraFolders.DesktopMenu",
        ])
        .output()
        .map(|o| {
            o.status.success()
                && String::from_utf8_lossy(&o.stdout).contains("AuraFolders.DesktopMenu")
        })
        .unwrap_or(false)
}

pub fn try_register_msix_context_menu(target_dir: &Path) -> bool {
    let msix = target_dir.join("AuraFoldersMenu.msix");
    if !msix.is_file() {
        return false;
    }
    let ps_cmd = format!(
        "Add-AppxPackage -Path '{}' -ExternalLocation '{}' -ErrorAction Stop",
        msix.to_string_lossy().replace('\'', "''"),
        target_dir.to_string_lossy().replace('\'', "''")
    );
    Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &ps_cmd,
        ])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn remove_msix_context_menu() {
    if !has_msix_context_menu() {
        return;
    }
    let _ = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            "Get-AppxPackage AuraFolders.DesktopMenu | Remove-AppxPackage -ErrorAction SilentlyContinue",
        ])
        .output();
}

pub fn set_context_menu(enabled: bool, target_dir: &Path, exe_path: &Path) -> bool {
    if !enabled {
        let _ = run_reg(&["delete", CONTEXT_MENU_REG_KEY, "/f"]);
        notify_shell();
        return false;
    }

    // Attempt Win11 sparse MSIX registration first if MSIX exists (succeeds when cert is trusted).
    let msix_ok = try_register_msix_context_menu(target_dir) || has_msix_context_menu();
    if msix_ok {
        // Keep HKCU key with ProgrammaticAccessOnly so AuraFoldersMenu.dll enabled() is true
        // while avoiding duplicate classic context menu entries.
        let _ = run_reg(&[
            "add",
            CONTEXT_MENU_REG_KEY,
            "/v",
            "ProgrammaticAccessOnly",
            "/t",
            "REG_SZ",
            "/d",
            "",
            "/f",
        ]);
        let _ = run_reg(&["delete", &format!(r"{}\shell", CONTEXT_MENU_REG_KEY), "/f"]);
        notify_shell();
        return true;
    }

    let exe = exe_path.to_string_lossy();
    let icon = format!("\"{}\",0", exe);
    let _ = run_reg(&[
        "delete",
        CONTEXT_MENU_REG_KEY,
        "/v",
        "ProgrammaticAccessOnly",
        "/f",
    ]);
    let _ = run_reg(&[
        "add",
        CONTEXT_MENU_REG_KEY,
        "/v",
        "MUIVerb",
        "/t",
        "REG_SZ",
        "/d",
        "Aura",
        "/f",
    ]);
    let _ = run_reg(&[
        "add",
        CONTEXT_MENU_REG_KEY,
        "/v",
        "SubCommands",
        "/t",
        "REG_SZ",
        "/d",
        "",
        "/f",
    ]);
    let _ = run_reg(&[
        "add",
        CONTEXT_MENU_REG_KEY,
        "/v",
        "Icon",
        "/t",
        "REG_SZ",
        "/d",
        &icon,
        "/f",
    ]);

    // Retire only renamed Aura verbs from earlier installations.
    for old in ["05_gallery","06_controls","07_mail","08_settings","09_search","10_layouts","11_desktop","14_inbox"]{
        let _=run_reg(&["delete",&format!(r"{}\shell\{}",CONTEXT_MENU_REG_KEY,old),"/f"]);
    }
    let items = include!("../../../shell/menu_items.rs");
    for (sub, label, act) in items {
        let key = format!(r"{}\shell\{}", CONTEXT_MENU_REG_KEY, sub);
        let cmd_key = format!(r"{}\command", key);
        let cmd_val = format!("\"{}\" --action={}", exe, act);
        let _ = run_reg(&["add", &key, "/ve", "/t", "REG_SZ", "/d", label, "/f"]);
        let _ = run_reg(&["add", &key, "/v", "Icon", "/t", "REG_SZ", "/d", &icon, "/f"]);
        let _ = run_reg(&["add", &cmd_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"]);
    }
    notify_shell();
    false
}

pub fn write_uninstall_entry(
    version: &str,
    target_dir: &Path,
    exe_path: &Path,
    uninstaller_path: &Path,
    estimated_kb: u32,
) {
    let display_icon = format!("\"{}\",0", exe_path.to_string_lossy());
    let install_loc = target_dir.to_string_lossy();
    let uninstall_cmd = format!("\"{}\" --uninstall", uninstaller_path.to_string_lossy());
    let quiet_cmd = format!(
        "\"{}\" --uninstall --quiet",
        uninstaller_path.to_string_lossy()
    );
    let size_str = estimated_kb.to_string();

    let entries = [
        ("DisplayName", "REG_SZ", "Aura"),
        ("DisplayVersion", "REG_SZ", version),
        ("Publisher", "REG_SZ", "Aura"),
        ("DisplayIcon", "REG_SZ", display_icon.as_str()),
        ("InstallLocation", "REG_SZ", install_loc.as_ref()),
        ("UninstallString", "REG_SZ", uninstall_cmd.as_str()),
        ("QuietUninstallString", "REG_SZ", quiet_cmd.as_str()),
        ("EstimatedSize", "REG_DWORD", size_str.as_str()),
        ("NoModify", "REG_DWORD", "1"),
        ("NoRepair", "REG_DWORD", "1"),
    ];

    for (name, kind, data) in entries {
        let _ = run_reg(&[
            "add",
            UNINSTALL_REG_KEY,
            "/v",
            name,
            "/t",
            kind,
            "/d",
            data,
            "/f",
        ]);
    }
}

pub fn remove_uninstall_entry() {
    let _ = run_reg(&["delete", UNINSTALL_REG_KEY, "/f"]);
}

pub fn launch_aura_normal_integrity(exe_path: &Path) -> Result<(), String> {
    if !exe_path.is_file() {
        return Err(format!("找不到 {}", exe_path.display()));
    }
    // Always launch via explorer.exe so Aura runs at normal (medium) user integrity.
    Command::new("explorer.exe")
        .arg(exe_path)
        .spawn()
        .map_err(|e| format!("启动 Aura 失败: {e}"))?;
    Ok(())
}

pub fn open_folder_in_explorer(dir: &Path) -> Result<(), String> {
    Command::new("explorer.exe")
        .arg(dir)
        .spawn()
        .map_err(|e| format!("无法打开目录: {e}"))?;
    Ok(())
}

pub fn schedule_self_cleanup(self_exe: &Path, target_dir: &Path) {
    let cmd_str = format!(
        "ping 127.0.0.1 -n 3 >NUL & del /F /Q \"{}\" & rmdir /Q \"{}\"",
        self_exe.to_string_lossy(),
        target_dir.to_string_lossy()
    );
    let _ = Command::new("cmd.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/C", &cmd_str])
        .spawn();
}
