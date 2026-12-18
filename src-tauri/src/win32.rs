#![cfg(windows)]

use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicIsize, Ordering};

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
};
use windows::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, ShellExecuteW, SIIGBF_BIGGERSIZEOK,
    SIIGBF_ICONONLY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, FindWindowExW, GetCursorPos, GetShellWindow, GetWindowLongPtrW,
    IsWindowVisible, SendMessageW, SetWindowLongPtrW, SetWindowPos, GWLP_HWNDPARENT, GWLP_WNDPROC,
    GWL_STYLE, HWND_BOTTOM, HWND_TOP, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SW_SHOWNORMAL, WM_COMMAND, WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCPAINT, WS_BORDER, WS_CAPTION,
    WS_DLGFRAME, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

static ORIG_WNDPROC: AtomicIsize = AtomicIsize::new(0);

unsafe extern "system" fn frameless_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        // Force non-client area to 0x0 and never paint classic/DWM ghost titlebars on focus/blur
        WM_NCCALCSIZE => return LRESULT(0),
        WM_NCPAINT => return LRESULT(0),
        WM_NCACTIVATE => return LRESULT(1),
        _ => {}
    }
    let orig = ORIG_WNDPROC.load(Ordering::Relaxed);
    if orig != 0 {
        let proc_fn: unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT =
            std::mem::transmute(orig);
        CallWindowProcW(Some(proc_fn), hwnd, msg, wparam, lparam)
    } else {
        LRESULT(0)
    }
}

pub fn extract_icon_png(file_path: &str, out_png: &Path, size: i32) -> bool {
    let p = Path::new(file_path);
    if !p.exists() {
        return false;
    }

    unsafe {
        let hr_init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr_init.is_ok();
        let ok = extract_icon_inner(file_path, out_png, size);
        if did_init {
            CoUninitialize();
        }
        ok
    }
}

unsafe fn extract_icon_inner(file_path: &str, out_png: &Path, size: i32) -> bool {
    let wide_path = HSTRING::from(file_path);
    let factory: IShellItemImageFactory = match SHCreateItemFromParsingName(&wide_path, None) {
        Ok(f) => f,
        Err(_) => return false,
    };

    let sz = SIZE { cx: size, cy: size };
    let hbm: HBITMAP = match factory.GetImage(sz, SIIGBF_ICONONLY) {
        Ok(b) if !b.is_invalid() => b,
        _ => match factory.GetImage(sz, SIIGBF_BIGGERSIZEOK) {
            Ok(b) if !b.is_invalid() => b,
            _ => return false,
        },
    };

    let saved = save_hbitmap_as_png(hbm, out_png);
    let _ = DeleteObject(HGDIOBJ(hbm.0));
    saved
}

unsafe fn save_hbitmap_as_png(hbm: HBITMAP, out_png: &Path) -> bool {
    let mut bm = BITMAP::default();
    let got = GetObjectW(
        HGDIOBJ(hbm.0),
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut bm as *mut _ as *mut _),
    );
    if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
        return false;
    }

    let w = bm.bmWidth as usize;
    let h = bm.bmHeight as usize;
    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: bm.bmWidth,
        biHeight: -bm.bmHeight, // top-down DIB
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };

    let mut pixels = vec![0u8; w * h * 4];
    let hdc = GetDC(HWND::default());
    let scanlines = GetDIBits(
        hdc,
        hbm,
        0,
        h as u32,
        Some(pixels.as_mut_ptr() as *mut _),
        &mut bmi,
        DIB_RGB_COLORS,
    );
    let _ = ReleaseDC(HWND::default(), hdc);
    if scanlines == 0 {
        return false;
    }

    // Check whether bitmap has non-zero alpha channel
    let has_alpha = pixels.chunks_exact(4).any(|px| px[3] != 0);

    // Convert BGRA -> RGBA
    for px in pixels.chunks_exact_mut(4) {
        px.swap(0, 2);
        if !has_alpha {
            px[3] = 255;
        }
    }

    if let Some(parent) = out_png.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let file = match File::create(out_png) {
        Ok(f) => f,
        Err(_) => return false,
    };
    let writer = BufWriter::new(file);
    let mut encoder = png::Encoder::new(writer, w as u32, h as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut png_writer = match encoder.write_header() {
        Ok(w) => w,
        Err(_) => return false,
    };
    png_writer.write_image_data(&pixels).is_ok()
}

pub fn attach_owner_to_desktop(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);

        // Strip EVERY chrome/caption/button style bit so no classic titlebar buttons can exist
        let mut style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let strip = (WS_CAPTION.0
            | WS_THICKFRAME.0
            | WS_BORDER.0
            | WS_DLGFRAME.0
            | WS_SYSMENU.0
            | WS_MINIMIZEBOX.0
            | WS_MAXIMIZEBOX.0) as isize;
        style &= !strip;
        style |= WS_POPUP.0 as isize;
        SetWindowLongPtrW(hwnd, GWL_STYLE, style);

        // Keep DWM compositing active (never DWMNCRP_DISABLED which draws Win7 classic chrome),
        // only disable outer window rounding on the invisible fullscreen overlay
        let corner: u32 = DWMWCP_DONOTROUND.0 as u32;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const _ as *const _,
            std::mem::size_of::<u32>() as u32,
        );

        // Subclass WndProc to suppress WM_NCCALCSIZE / WM_NCPAINT / WM_NCACTIVATE permanently
        if ORIG_WNDPROC.load(Ordering::Relaxed) == 0 {
            let prev = SetWindowLongPtrW(hwnd, GWLP_WNDPROC, frameless_wndproc as *const () as isize);
            if prev != 0 {
                ORIG_WNDPROC.store(prev, Ordering::Relaxed);
            }
        }

        let progman = GetShellWindow();
        if !progman.is_invalid() {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, progman.0 as isize);
        }

        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

pub fn pin_bottom(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn bring_top(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let _ = SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
    }
}

pub fn get_cursor_pos() -> Option<(i32, i32)> {
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_ok() {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

unsafe fn get_desktop_def_view() -> Option<HWND> {
    let progman = GetShellWindow();
    if !progman.is_invalid() {
        if let Ok(def) = FindWindowExW(
            progman,
            HWND::default(),
            &HSTRING::from("SHELLDLL_DefView"),
            PCWSTR::null(),
        ) {
            if !def.is_invalid() {
                return Some(def);
            }
        }
    }
    let mut worker = HWND::default();
    while let Ok(w) = FindWindowExW(
        HWND::default(),
        worker,
        &HSTRING::from("WorkerW"),
        PCWSTR::null(),
    ) {
        if w.is_invalid() {
            break;
        }
        worker = w;
        if let Ok(def) = FindWindowExW(
            worker,
            HWND::default(),
            &HSTRING::from("SHELLDLL_DefView"),
            PCWSTR::null(),
        ) {
            if !def.is_invalid() {
                return Some(def);
            }
        }
    }
    None
}

pub fn get_desktop_icons_visible() -> bool {
    unsafe {
        let Some(def_view) = get_desktop_def_view() else {
            return true;
        };
        if let Ok(lv) = FindWindowExW(
            def_view,
            HWND::default(),
            &HSTRING::from("SysListView32"),
            &HSTRING::from("FolderView"),
        ) {
            if !lv.is_invalid() {
                return IsWindowVisible(lv).as_bool();
            }
        }
        true
    }
}

pub fn set_desktop_icons_visible(visible: bool) -> bool {
    unsafe {
        let Some(def_view) = get_desktop_def_view() else {
            return false;
        };
        let currently = get_desktop_icons_visible();
        if currently != visible {
            let _ = SendMessageW(def_view, WM_COMMAND, WPARAM(0x7402), LPARAM(0));
        }
        true
    }
}

pub fn open_path(target: &str) -> Result<(), String> {
    unsafe {
        let hinst = ShellExecuteW(
            HWND::default(),
            &HSTRING::from("open"),
            &HSTRING::from(target),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        if (hinst.0 as isize) <= 32 {
            Err(format!("ShellExecuteW failed with code {}", hinst.0 as isize))
        } else {
            Ok(())
        }
    }
}

pub fn show_in_folder(target: &str) {
    let arg = format!("/select,\"{}\"", target);
    let _ = Command::new("explorer.exe").arg(arg).spawn();
}

pub fn get_wallpaper_path() -> Option<String> {
    // Check HKCU\Control Panel\Desktop\WallPaper via reg query or fallback TranscodedWallpaper
    if let Ok(output) = Command::new("reg.exe")
        .args(["query", r"HKCU\Control Panel\Desktop", "/v", "WallPaper"])
        .output()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            if line.contains("WallPaper") && line.contains("REG_SZ") {
                if let Some(idx) = line.find("REG_SZ") {
                    let p = line[idx + 6..].trim();
                    if !p.is_empty() && Path::new(p).exists() {
                        return Some(p.to_string());
                    }
                }
            }
        }
    }

    if let Ok(appdata) = std::env::var("APPDATA") {
        let tc = Path::new(&appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Themes")
            .join("TranscodedWallpaper");
        if tc.exists() {
            return Some(tc.to_string_lossy().to_string());
        }
    }
    None
}

fn run_reg(args: &[&str]) -> bool {
    Command::new("reg.exe")
        .args(args)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn is_context_menu_registered() -> bool {
    run_reg(&[
        "query",
        r"HKCU\Software\Classes\Directory\Background\shell\AuraFolders",
    ])
}

pub fn set_context_menu_registered(enabled: bool) -> bool {
    let base = r"HKCU\Software\Classes\Directory\Background\shell\AuraFolders";
    if !enabled {
        run_reg(&["delete", base, "/f"]);
        return false;
    }

    let exe = match std::env::current_exe() {
        Ok(p) => p.to_string_lossy().to_string(),
        Err(_) => return false,
    };

    run_reg(&["add", base, "/v", "MUIVerb", "/t", "REG_SZ", "/d", "AuraFolders 手机文件夹", "/f"]);
    run_reg(&["add", base, "/v", "SubCommands", "/t", "REG_SZ", "/d", "", "/f"]);

    let items = [
        ("01_large", "新建大文件夹 (2×2)", "new-large"),
        ("02_small", "新建小文件夹 (1×1)", "new-small"),
        ("03_settings", "外观与动效设置", "open-settings"),
    ];
    for (sub, label, act) in items {
        let key = format!(r"{}\shell\{}", base, sub);
        let cmd_key = format!(r"{}\command", key);
        let cmd_val = format!("\"{}\" --action={}", exe, act);
        run_reg(&["add", &key, "/ve", "/t", "REG_SZ", "/d", label, "/f"]);
        run_reg(&["add", &cmd_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"]);
    }
    true
}

pub fn set_launch_at_login(enabled: bool) {
    let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    if !enabled {
        run_reg(&["delete", run_key, "/v", "AuraFolders", "/f"]);
        return;
    }
    if let Ok(exe) = std::env::current_exe() {
        let val = format!("\"{}\"", exe.to_string_lossy());
        run_reg(&["add", run_key, "/v", "AuraFolders", "/t", "REG_SZ", "/d", &val, "/f"]);
    }
}
