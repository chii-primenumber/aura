#![cfg(windows)]

use std::fs::File;
use std::io::BufWriter;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use windows::Win32::Graphics::Gdi::{CombineRgn, CreateRectRgn, SetWindowRgn, HRGN, RGN_OR};
use windows::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
};
use windows::Win32::UI::WindowsAndMessaging::{WM_DISPLAYCHANGE, WM_SETTINGCHANGE};

pub static DISPLAY_EVENTS: OnceLock<std::sync::mpsc::SyncSender<()>> = OnceLock::new();

// Windows owns the combined region after a successful SetWindowRgn.
// Keeping the webview interactive inside this region also enables Explorer OLE drops.
pub fn apply_region(raw: isize, rects: &[super::Rect], scale: f64, full: bool) -> bool {
    unsafe {
        let hwnd = HWND(raw as *mut _);
        if full {
            return SetWindowRgn(hwnd, HRGN::default(), true) != 0;
        }
        let region = CreateRectRgn(0, 0, 0, 0);
        if region.is_invalid() {
            return false;
        }
        for r in rects {
            let part = CreateRectRgn(
                ((r.x - 6.0) * scale).floor() as i32,
                ((r.y - 6.0) * scale).floor() as i32,
                ((r.x + r.width + 6.0) * scale).ceil() as i32,
                ((r.y + r.height + 6.0) * scale).ceil() as i32,
            );
            if !part.is_invalid() {
                CombineRgn(region, region, part, RGN_OR);
                let _ = DeleteObject(HGDIOBJ(part.0));
            }
        }
        if SetWindowRgn(hwnd, region, true) != 0 {
            return true;
        }
        let _ = DeleteObject(HGDIOBJ(region.0));
        false
    }
}

pub fn dark_apps() -> bool {
    let mut light = 1u32;
    let mut size = 4;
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

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};

use windows::core::{Interface, HSTRING, PCWSTR};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, MAX_PATH, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
};
use windows::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile, CLSCTX_ALL,
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ, STGM_READWRITE,
};
use windows::Win32::UI::Shell::{
    DesktopWallpaper, IDesktopWallpaper, ILCreateFromPathW, ILFree, IShellItemImageFactory,
    IShellLinkW, SHChangeNotify, SHCreateItemFromParsingName, SHOpenFolderAndSelectItems,
    ShellExecuteW, ShellLink, DWPOS_CENTER, DWPOS_FILL, DWPOS_FIT, DWPOS_SPAN, DWPOS_STRETCH,
    DWPOS_TILE, SHCNE_ASSOCCHANGED, SHCNE_CREATE, SHCNE_DELETE, SHCNE_ID, SHCNE_UPDATEITEM,
    SHCNF_FLUSHNOWAIT, SHCNF_IDLIST, SHCNF_PATHW, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_RIGHTDOWN,
    MOUSEEVENTF_RIGHTUP, MOUSEINPUT, VK_LBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, ChangeWindowMessageFilter, EnumWindows, FindWindowExW, GetAncestor,
    GetClassNameW, GetCursorPos, GetForegroundWindow, GetShellWindow, GetWindowLongPtrW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SendMessageW, SetForegroundWindow,
    SetWindowLongPtrW, SetWindowPos, GA_ROOT, GWLP_HWNDPARENT, GWLP_WNDPROC, GWL_EXSTYLE,
    GWL_STYLE, HWND_BOTTOM, HWND_NOTOPMOST, HWND_TOP, HWND_TOPMOST, MA_NOACTIVATE, MSGFLT_ADD,
    SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_SHOWNORMAL,
    STYLESTRUCT, WINDOWPOS, WM_COMMAND, WM_CONTEXTMENU, WM_COPYDATA, WM_LBUTTONUP,
    WM_MOUSEACTIVATE, WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCPAINT, WM_RBUTTONUP, WM_STYLECHANGING,
    WM_WINDOWPOSCHANGING, WS_BORDER, WS_CAPTION, WS_DLGFRAME, WS_EX_CLIENTEDGE,
    WS_EX_DLGMODALFRAME, WS_EX_NOACTIVATE, WS_EX_STATICEDGE, WS_EX_WINDOWEDGE, WS_MAXIMIZEBOX,
    WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME, WindowFromPoint,
};

static ORIG_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static OVERLAY_ORIG_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static KEEP_BOTTOM: AtomicBool = AtomicBool::new(false);
static INLINE_EDIT_ACTIVE: AtomicBool = AtomicBool::new(false);

const FRAMELESS_STRIP_STYLE: u32 = WS_CAPTION.0
    | WS_THICKFRAME.0
    | WS_BORDER.0
    | WS_DLGFRAME.0
    | WS_SYSMENU.0
    | WS_MINIMIZEBOX.0
    | WS_MAXIMIZEBOX.0;

const FRAMELESS_STRIP_EXSTYLE: u32 = WS_EX_WINDOWEDGE.0
    | WS_EX_DLGMODALFRAME.0
    | WS_EX_CLIENTEDGE.0
    | WS_EX_STATICEDGE.0;

pub(crate) fn sanitize_frameless_style(style: u32) -> u32 {
    (style & !FRAMELESS_STRIP_STYLE) | WS_POPUP.0
}

pub(crate) fn sanitize_frameless_exstyle(ex_style: u32) -> u32 {
    ex_style & !FRAMELESS_STRIP_EXSTYLE
}

unsafe fn sanitize_stylechanging(wparam: WPARAM, lparam: LPARAM) {
    if lparam.0 == 0 {
        return;
    }
    let kind = wparam.0 as i32;
    if kind == GWL_STYLE.0 {
        let ss = &mut *(lparam.0 as *mut STYLESTRUCT);
        ss.styleNew = sanitize_frameless_style(ss.styleNew);
    } else if kind == GWL_EXSTYLE.0 {
        let ss = &mut *(lparam.0 as *mut STYLESTRUCT);
        ss.styleNew = sanitize_frameless_exstyle(ss.styleNew);
    }
}

unsafe fn apply_frameless_styles(hwnd: HWND) {
    let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
    let next_style = sanitize_frameless_style(style);
    if next_style != style {
        SetWindowLongPtrW(hwnd, GWL_STYLE, next_style as isize);
    }

    let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
    let next_ex_style = sanitize_frameless_exstyle(ex_style);
    if next_ex_style != ex_style {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex_style as isize);
    }

    // Keep DWM compositing active (never DWMNCRP_DISABLED which draws Win7 classic chrome),
    // only disable outer window rounding on the invisible fullscreen overlay.
    let corner: u32 = DWMWCP_DONOTROUND.0 as u32;
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE,
        &corner as *const _ as *const _,
        std::mem::size_of::<u32>() as u32,
    );
}

pub fn set_keep_bottom(keep: bool) {
    KEEP_BOTTOM.store(keep, Ordering::SeqCst);
}

pub fn set_inline_edit_active(active: bool) {
    INLINE_EDIT_ACTIVE.store(active, Ordering::SeqCst);
}

unsafe extern "system" fn overlay_frameless_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_STYLECHANGING => {
            sanitize_stylechanging(wparam, lparam);
            return LRESULT(0);
        }
        WM_NCCALCSIZE => return LRESULT(0),
        WM_NCPAINT => return LRESULT(0),
        WM_NCACTIVATE => return LRESULT(1),
        _ => {}
    }
    let orig = OVERLAY_ORIG_WNDPROC.load(Ordering::Relaxed);
    if orig != 0 {
        let proc_fn: unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT =
            std::mem::transmute(orig);
        CallWindowProcW(Some(proc_fn), hwnd, msg, wparam, lparam)
    } else {
        LRESULT(0)
    }
}

unsafe extern "system" fn frameless_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_STYLECHANGING => {
            sanitize_stylechanging(wparam, lparam);
            return LRESULT(0);
        }
        WM_DISPLAYCHANGE | WM_SETTINGCHANGE => {
            if let Some(tx) = DISPLAY_EVENTS.get() {
                let _ = tx.try_send(());
            }
        }
        // Prevent desktop-pinned folder clicks/drags from activating or raising the overlay above other apps.
        // While inline-editing a desktop card (e.g. memo), allow activation for keyboard/IME focus
        // while WM_WINDOWPOSCHANGING below keeps the window pinned at HWND_BOTTOM.
        WM_MOUSEACTIVATE
            if KEEP_BOTTOM.load(Ordering::SeqCst)
                && !INLINE_EDIT_ACTIVE.load(Ordering::SeqCst) =>
        {
            return LRESULT(MA_NOACTIVATE as isize);
        }
        WM_WINDOWPOSCHANGING if KEEP_BOTTOM.load(Ordering::SeqCst) && lparam.0 != 0 => {
            let wp = &mut *(lparam.0 as *mut WINDOWPOS);
            if (wp.flags.0 & SWP_NOZORDER.0) == 0 {
                wp.hwndInsertAfter = HWND_BOTTOM;
            }
        }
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

fn expand_env_vars(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if let Some(rel_end) = raw[i + 1..].find('%') {
                let end = i + 1 + rel_end;
                let key = &raw[i + 1..end];
                if !key.is_empty() {
                    if let Ok(val) = std::env::var(key) {
                        out.push_str(&val);
                        i = end + 1;
                        continue;
                    }
                }
            }
        }
        let ch = raw[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn decode_png_bytes_to_rgba(bytes: &[u8]) -> Option<(usize, usize, Vec<u8>)> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(
        png::Transformations::EXPAND | png::Transformations::STRIP_16 | png::Transformations::ALPHA,
    );
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    let w = info.width as usize;
    let h = info.height as usize;
    let raw = &buf[..info.buffer_size()];
    let rgba = match info.color_type {
        png::ColorType::Rgba => raw.to_vec(),
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity(w * h * 4);
            for px in raw.chunks_exact(3) {
                out.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity(w * h * 4);
            for px in raw.chunks_exact(2) {
                out.extend_from_slice(&[px[0], px[0], px[0], px[1]]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity(w * h * 4);
            for &g in raw {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            out
        }
        _ => return None,
    };
    if rgba.len() == w * h * 4 && w > 0 && h > 0 {
        Some((w, h, rgba))
    } else {
        None
    }
}

fn decode_ico_dib_to_rgba(
    entry: &[u8],
    expected_w: usize,
    expected_h: usize,
) -> Option<(usize, usize, Vec<u8>)> {
    if entry.len() < 40 {
        return None;
    }
    let header_size = u32::from_le_bytes(entry[0..4].try_into().ok()?) as usize;
    if header_size < 40 || entry.len() < header_size {
        return None;
    }
    let bi_width = i32::from_le_bytes(entry[4..8].try_into().ok()?).unsigned_abs() as usize;
    let bi_height_raw = i32::from_le_bytes(entry[8..12].try_into().ok()?);
    let top_down = bi_height_raw < 0;
    let bi_height = (bi_height_raw.unsigned_abs() as usize) / 2;
    let bpp = u16::from_le_bytes(entry[14..16].try_into().ok()?);
    let compression = u32::from_le_bytes(entry[16..20].try_into().ok()?);
    if compression != 0 || (bpp != 32 && bpp != 24) {
        return None;
    }
    let w = if bi_width > 0 { bi_width } else { expected_w };
    let h = if bi_height > 0 { bi_height } else { expected_h };
    if w == 0 || h == 0 || w > 1024 || h > 1024 {
        return None;
    }
    let row_stride = ((w * bpp as usize + 31) / 32) * 4;
    let xor_len = row_stride.checked_mul(h)?;
    if entry.len() < header_size + xor_len {
        return None;
    }
    let xor_data = &entry[header_size..header_size + xor_len];
    let and_stride = ((w + 31) / 32) * 4;
    let and_offset = header_size + xor_len;
    let has_and = entry.len() >= and_offset + and_stride * h;
    let and_data = if has_and {
        &entry[and_offset..and_offset + and_stride * h]
    } else {
        &[]
    };

    let mut rgba = vec![0u8; w * h * 4];
    let mut any_alpha = false;
    for y in 0..h {
        let src_y = if top_down { y } else { h - 1 - y };
        let row = &xor_data[src_y * row_stride..(src_y + 1) * row_stride];
        for x in 0..w {
            let dst = (y * w + x) * 4;
            if bpp == 32 {
                let b = row[x * 4];
                let g = row[x * 4 + 1];
                let r = row[x * 4 + 2];
                let a = row[x * 4 + 3];
                if a != 0 {
                    any_alpha = true;
                }
                rgba[dst] = r;
                rgba[dst + 1] = g;
                rgba[dst + 2] = b;
                rgba[dst + 3] = a;
            } else {
                let b = row[x * 3];
                let g = row[x * 3 + 1];
                let r = row[x * 3 + 2];
                rgba[dst] = r;
                rgba[dst + 1] = g;
                rgba[dst + 2] = b;
                rgba[dst + 3] = 255;
            }
        }
    }
    if (!any_alpha || bpp == 24) && has_and {
        for y in 0..h {
            let src_y = if top_down { y } else { h - 1 - y };
            let mask_row = &and_data[src_y * and_stride..(src_y + 1) * and_stride];
            for x in 0..w {
                let masked = (mask_row[x / 8] & (0x80 >> (x % 8))) != 0;
                rgba[(y * w + x) * 4 + 3] = if masked { 0 } else { 255 };
            }
        }
    }
    Some((w, h, rgba))
}

fn decode_best_ico_rgba(ico_path: &Path) -> Option<(usize, usize, Vec<u8>)> {
    let data = std::fs::read(ico_path).ok()?;
    if data.len() < 6 {
        return None;
    }
    let reserved = u16::from_le_bytes([data[0], data[1]]);
    let ico_type = u16::from_le_bytes([data[2], data[3]]);
    let count = u16::from_le_bytes([data[4], data[5]]) as usize;
    if reserved != 0 || ico_type != 1 || count == 0 || data.len() < 6 + count * 16 {
        return None;
    }

    let mut entries: Vec<(usize, usize, u16, bool, usize, usize)> = Vec::with_capacity(count);
    for i in 0..count {
        let base = 6 + i * 16;
        let w = if data[base] == 0 { 256 } else { data[base] as usize };
        let h = if data[base + 1] == 0 { 256 } else { data[base + 1] as usize };
        let bpp = u16::from_le_bytes([data[base + 6], data[base + 7]]);
        let sz = u32::from_le_bytes(data[base + 8..base + 12].try_into().ok()?) as usize;
        let off = u32::from_le_bytes(data[base + 12..base + 16].try_into().ok()?) as usize;
        if sz == 0 || off + sz > data.len() {
            continue;
        }
        let is_png = sz >= 8 && &data[off..off + 8] == b"\x89PNG\r\n\x1a\n";
        entries.push((w, h, bpp, is_png, off, sz));
    }

    entries.sort_by(|a, b| {
        b.0.max(b.1)
            .cmp(&a.0.max(a.1))
            .then_with(|| b.3.cmp(&a.3))
            .then_with(|| b.2.cmp(&a.2))
    });

    for (w, h, _bpp, is_png, off, sz) in entries {
        let slice = &data[off..off + sz];
        let decoded = if is_png {
            decode_png_bytes_to_rgba(slice)
        } else {
            decode_ico_dib_to_rgba(slice, w, h)
        };
        if let Some(res) = decoded {
            return Some(res);
        }
    }
    None
}

fn parse_url_icon_file(url_path: &Path) -> Option<(std::path::PathBuf, i32)> {
    let bytes = std::fs::read(url_path).ok()?;
    let text = if bytes.starts_with(&[0xFF, 0xFE]) && bytes.len() >= 4 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    };
    let mut icon_file: Option<String> = None;
    let mut icon_index: i32 = 0;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim().eq_ignore_ascii_case("IconFile") {
                let expanded = expand_env_vars(v.trim().trim_matches('"'));
                if !expanded.is_empty() {
                    icon_file = Some(expanded);
                }
            } else if k.trim().eq_ignore_ascii_case("IconIndex") {
                icon_index = v.trim().parse::<i32>().unwrap_or(0);
            }
        }
    }
    icon_file.map(|p| (std::path::PathBuf::from(p), icon_index))
}

unsafe fn resolve_lnk_icon_location(lnk_path: &str) -> Option<(std::path::PathBuf, i32)> {
    let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
    let persist: IPersistFile = link.cast().ok()?;
    persist.Load(&HSTRING::from(lnk_path), STGM_READ).ok()?;
    let mut buf = [0u16; MAX_PATH as usize * 4];
    let mut idx = 0i32;
    if link.GetIconLocation(&mut buf, &mut idx).is_ok() {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let raw = String::from_utf16_lossy(&buf[..end]);
        let expanded = expand_env_vars(raw.trim().trim_matches('"'));
        if !expanded.is_empty() {
            return Some((std::path::PathBuf::from(expanded), idx));
        }
    }
    None
}

fn find_alpha_bbox(
    w: usize,
    h: usize,
    rgba: &[u8],
    min_alpha: u8,
) -> Option<(usize, usize, usize, usize)> {
    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0usize;
    let mut max_y = 0usize;
    let mut found = false;
    for y in 0..h {
        let row = y * w * 4;
        for x in 0..w {
            if rgba[row + x * 4 + 3] >= min_alpha {
                found = true;
                if x < min_x {
                    min_x = x;
                }
                if y < min_y {
                    min_y = y;
                }
                if x > max_x {
                    max_x = x;
                }
                if y > max_y {
                    max_y = y;
                }
            }
        }
    }
    if found {
        Some((min_x, min_y, max_x, max_y))
    } else {
        None
    }
}

/// Detect and strip Windows Shell's translucent outer "Jumbo fallback frame"
/// (a faint 1-2px rounded border near canvas edges surrounding a small centered 32-64px icon).
fn strip_shell_jumbo_frame(w: usize, h: usize, rgba: &mut [u8]) -> bool {
    if w < 128 || h < 128 {
        return false;
    }
    let Some((cx0, cy0, cx1, cy1)) = find_alpha_bbox(w, h, rgba, 110) else {
        return false;
    };
    let Some((ax0, ay0, ax1, ay1)) = find_alpha_bbox(w, h, rgba, 16) else {
        return false;
    };
    let cw = cx1 - cx0 + 1;
    let ch = cy1 - cy0 + 1;
    let aw = ax1 - ax0 + 1;
    let ah = ay1 - ay0 + 1;

    if cw.max(ch) > (w.max(h) * 58) / 100 || aw < (w * 88) / 100 || ah < (h * 88) / 100 {
        return false;
    }

    let pad = 6usize;
    let mx0 = cx0.saturating_sub(pad);
    let my0 = cy0.saturating_sub(pad);
    let mx1 = (cx1 + pad).min(w - 1);
    let my1 = (cy1 + pad).min(h - 1);
    if mx0 < 12 || my0 < 12 || mx1 + 12 >= w || my1 + 12 >= h {
        return false;
    }

    let mut total = 0usize;
    let mut transparent = 0usize;
    for x in mx0..=mx1 {
        for &y in &[my0, my1] {
            total += 1;
            if rgba[(y * w + x) * 4 + 3] <= 10 {
                transparent += 1;
            }
        }
    }
    for y in my0..=my1 {
        for &x in &[mx0, mx1] {
            total += 1;
            if rgba[(y * w + x) * 4 + 3] <= 10 {
                transparent += 1;
            }
        }
    }
    if total == 0 || transparent * 100 < total * 96 {
        return false;
    }

    let keep_x0 = cx0.saturating_sub(3);
    let keep_y0 = cy0.saturating_sub(3);
    let keep_x1 = (cx1 + 3).min(w - 1);
    let keep_y1 = (cy1 + 3).min(h - 1);
    for y in 0..h {
        let row = y * w * 4;
        for x in 0..w {
            if x < keep_x0 || x > keep_x1 || y < keep_y0 || y > keep_y1 {
                let i = row + x * 4;
                rgba[i] = 0;
                rgba[i + 1] = 0;
                rgba[i + 2] = 0;
                rgba[i + 3] = 0;
            }
        }
    }
    true
}

#[inline]
fn catmull_rom(t: f32) -> f32 {
    let x = t.abs();
    if x < 1.0 {
        1.5 * x * x * x - 2.5 * x * x + 1.0
    } else if x < 2.0 {
        -0.5 * x * x * x + 2.5 * x * x - 4.0 * x + 2.0
    } else {
        0.0
    }
}

/// Normalize oversized transparent padding (or stripped Jumbo frames) while preserving aspect ratio
/// and leaving normal well-proportioned icons untouched.
pub(crate) fn normalize_icon_rgba(
    w: usize,
    h: usize,
    mut rgba: Vec<u8>,
    target_size: usize,
) -> (usize, usize, Vec<u8>) {
    if w == 0 || h == 0 || rgba.len() != w * h * 4 {
        return (w, h, rgba);
    }

    let stripped_jumbo = strip_shell_jumbo_frame(w, h, &mut rgba);
    let Some((x0, y0, x1, y1)) = find_alpha_bbox(w, h, &rgba, 12) else {
        return (w, h, rgba);
    };

    let cw = x1 - x0 + 1;
    let ch = y1 - y0 + 1;
    let cmax = cw.max(ch);
    let fill_ratio = cmax as f32 / w.max(h) as f32;

    if !stripped_jumbo && fill_ratio >= 0.78 && w == h && w >= 128 {
        return (w, h, rgba);
    }

    let out = target_size.max(128);
    let desired_max = (out as f32 * 0.88).round();
    let scale = desired_max / cmax as f32;
    let dst_w = ((cw as f32 * scale).round() as usize).clamp(1, out);
    let dst_h = ((ch as f32 * scale).round() as usize).clamp(1, out);
    let off_x = (out - dst_w) / 2;
    let off_y = (out - dst_h) / 2;

    let mut dst = vec![0u8; out * out * 4];
    for dy in 0..dst_h {
        let sy = (dy as f32 + 0.5) * (ch as f32 / dst_h as f32) - 0.5;
        let iy = sy.floor() as isize;
        let fy = sy - iy as f32;
        let wy = [
            catmull_rom(fy + 1.0),
            catmull_rom(fy),
            catmull_rom(fy - 1.0),
            catmull_rom(fy - 2.0),
        ];

        for dx in 0..dst_w {
            let sx = (dx as f32 + 0.5) * (cw as f32 / dst_w as f32) - 0.5;
            let ix = sx.floor() as isize;
            let fx = sx - ix as f32;
            let wx = [
                catmull_rom(fx + 1.0),
                catmull_rom(fx),
                catmull_rom(fx - 1.0),
                catmull_rom(fx - 2.0),
            ];

            let mut pr = 0.0f32;
            let mut pg = 0.0f32;
            let mut pb = 0.0f32;
            let mut pa = 0.0f32;

            for ky in 0..4 {
                let cy = (iy + ky as isize - 1).clamp(0, ch as isize - 1) as usize;
                let src_y = y0 + cy;
                let row = src_y * w * 4;
                let wy_k = wy[ky];
                for kx in 0..4 {
                    let cx = (ix + kx as isize - 1).clamp(0, cw as isize - 1) as usize;
                    let idx = row + (x0 + cx) * 4;
                    let wt = wy_k * wx[kx];
                    let a = rgba[idx + 3] as f32 / 255.0;
                    pr += (rgba[idx] as f32) * a * wt;
                    pg += (rgba[idx + 1] as f32) * a * wt;
                    pb += (rgba[idx + 2] as f32) * a * wt;
                    pa += a * wt;
                }
            }

            let out_idx = ((off_y + dy) * out + (off_x + dx)) * 4;
            let a_clamped = pa.clamp(0.0, 1.0);
            if a_clamped > 0.002 {
                dst[out_idx] = (pr / a_clamped).round().clamp(0.0, 255.0) as u8;
                dst[out_idx + 1] = (pg / a_clamped).round().clamp(0.0, 255.0) as u8;
                dst[out_idx + 2] = (pb / a_clamped).round().clamp(0.0, 255.0) as u8;
                dst[out_idx + 3] = (a_clamped * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    (out, out, dst)
}

unsafe fn extract_hbitmap_rgba(file_path: &str, size: i32) -> Option<(usize, usize, Vec<u8>)> {
    let wide_path = HSTRING::from(file_path);
    let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&wide_path, None).ok()?;

    let sz = SIZE { cx: size, cy: size };
    let hbm: HBITMAP = match factory.GetImage(sz, SIIGBF_ICONONLY) {
        Ok(b) if !b.is_invalid() => b,
        _ => match factory.GetImage(sz, SIIGBF_BIGGERSIZEOK) {
            Ok(b) if !b.is_invalid() => b,
            _ => return None,
        },
    };

    let mut bm = BITMAP::default();
    let got = GetObjectW(
        HGDIOBJ(hbm.0),
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut bm as *mut _ as *mut _),
    );
    if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
        let _ = DeleteObject(HGDIOBJ(hbm.0));
        return None;
    }

    let w = bm.bmWidth as usize;
    let h = bm.bmHeight as usize;
    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: bm.bmWidth,
        biHeight: -bm.bmHeight,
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
    let _ = DeleteObject(HGDIOBJ(hbm.0));
    if scanlines == 0 {
        return None;
    }

    let has_alpha = pixels.chunks_exact(4).any(|px| px[3] != 0);
    for px in pixels.chunks_exact_mut(4) {
        px.swap(0, 2);
        if !has_alpha {
            px[3] = 255;
        }
    }
    Some((w, h, pixels))
}

fn write_rgba_png(w: usize, h: usize, rgba: &[u8], out_png: &Path) -> bool {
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
    png_writer.write_image_data(rgba).is_ok()
}

unsafe fn extract_icon_inner(file_path: &str, out_png: &Path, size: i32) -> bool {
    let p = Path::new(file_path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let direct_rgba = if ext == "ico" {
        decode_best_ico_rgba(p)
    } else if ext == "url" {
        parse_url_icon_file(p).and_then(|(icon_path, idx)| {
            if !icon_path.exists() {
                return None;
            }
            let iext = icon_path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if iext == "ico" {
                decode_best_ico_rgba(&icon_path)
            } else if iext == "png" {
                std::fs::read(&icon_path)
                    .ok()
                    .and_then(|b| decode_png_bytes_to_rgba(&b))
            } else if idx == 0 {
                extract_hbitmap_rgba(&icon_path.to_string_lossy(), size)
            } else {
                None
            }
        })
    } else if ext == "lnk" {
        resolve_lnk_icon_location(file_path).and_then(|(icon_path, idx)| {
            if !icon_path.exists() {
                return None;
            }
            let iext = icon_path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if iext == "ico" {
                decode_best_ico_rgba(&icon_path)
            } else if iext == "png" {
                std::fs::read(&icon_path)
                    .ok()
                    .and_then(|b| decode_png_bytes_to_rgba(&b))
            } else if idx == 0 {
                extract_hbitmap_rgba(&icon_path.to_string_lossy(), size)
            } else {
                None
            }
        })
    } else {
        None
    };

    let Some((w, h, rgba)) = direct_rgba.or_else(|| extract_hbitmap_rgba(file_path, size)) else {
        return false;
    };

    let (nw, nh, nrgba) = normalize_icon_rgba(w, h, rgba, size.max(128) as usize);
    write_rgba_png(nw, nh, &nrgba, out_png)
}

pub fn attach_owner_to_desktop(hwnd_raw: isize, pinned: bool) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);

        // Subclass first so WM_STYLECHANGING immediately guards every subsequent style write
        // (including tao WindowState::set_window_flags calls on set_ignore_cursor_events / show).
        if ORIG_WNDPROC.load(Ordering::Relaxed) == 0 {
            let prev =
                SetWindowLongPtrW(hwnd, GWLP_WNDPROC, frameless_wndproc as *const () as isize);
            if prev != 0 {
                ORIG_WNDPROC.store(prev, Ordering::Relaxed);
            }
        }

        apply_frameless_styles(hwnd);

        let progman = GetShellWindow();
        if pinned && !progman.is_invalid() {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, progman.0 as isize);
        }
        set_keep_bottom(pinned);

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

pub fn setup_overlay_window(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);

        if OVERLAY_ORIG_WNDPROC.load(Ordering::Relaxed) == 0 {
            let prev = SetWindowLongPtrW(
                hwnd,
                GWLP_WNDPROC,
                overlay_frameless_wndproc as *const () as isize,
            );
            if prev != 0 {
                OVERLAY_ORIG_WNDPROC.store(prev, Ordering::Relaxed);
            }
        }

        apply_frameless_styles(hwnd);

        let _ = SetWindowPos(
            hwnd,
            HWND_TOP,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

pub fn setup_mail_window(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let corner: u32 = DWMWCP_ROUND.0 as u32;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const _ as *const _,
            std::mem::size_of::<u32>() as u32,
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

pub fn focus_bottom_window(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let _ = SetForegroundWindow(hwnd);
    }
}

pub fn is_mouse_button_down() -> bool {
    unsafe {
        ((GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16) & 0x8000) != 0
            || ((GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16) & 0x8000) != 0
    }
}

pub fn bring_top(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let _ = SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
    }
}

pub fn bring_topmost(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        let _ = SetForegroundWindow(hwnd);
    }
}

pub fn clear_topmost(hwnd_raw: isize) {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let _ = SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn is_tray_shell_hwnd(raw: isize) -> bool {
    if raw == 0 {
        return false;
    }
    let hwnd = HWND(raw as *mut _);
    let is_tray_cls = |cls: &str| {
        matches!(
            cls,
            "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
        )
    };
    if is_tray_cls(&class_name_of(hwnd)) {
        return true;
    }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    !root.is_invalid() && is_tray_cls(&class_name_of(root))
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
        get_desktop_icons_visible() == visible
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
            Err(format!(
                "ShellExecuteW failed with code {}",
                hinst.0 as isize
            ))
        } else {
            Ok(())
        }
    }
}

pub fn allow_single_instance_ipc() {
    unsafe {
        let _ = ChangeWindowMessageFilter(WM_COPYDATA, MSGFLT_ADD);
    }
}

fn resolve_lnk_target(path: &str) -> Option<String> {
    if !path.to_lowercase().ends_with(".lnk") {
        return None;
    }
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        let mut resolved = None;
        if let Ok(link) = CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER) {
            if let Ok(persist) = link.cast::<IPersistFile>() {
                if persist.Load(&HSTRING::from(path), STGM_READ).is_ok() {
                    let mut buf = [0u16; MAX_PATH as usize * 4];
                    if link
                        .GetPath(&mut buf, std::ptr::null_mut(), 0)
                        .is_ok()
                    {
                        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                        let target = String::from_utf16_lossy(&buf[..len]);
                        if !target.is_empty() && Path::new(&target).exists() {
                            resolved = Some(target);
                        }
                    }
                }
            }
        }
        if did_init {
            CoUninitialize();
        }
        resolved
    }
}

pub fn show_in_folder(target: &str) {
    let reveal = resolve_lnk_target(target).unwrap_or_else(|| target.to_string());
    let wide = HSTRING::from(&reveal);
    let ok = unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        let pidl = ILCreateFromPathW(PCWSTR(wide.as_ptr()));
        let res = if !pidl.is_null() {
            let r = SHOpenFolderAndSelectItems(pidl, None, 0).is_ok();
            ILFree(Some(pidl));
            r
        } else {
            false
        };
        if did_init {
            CoUninitialize();
        }
        res
    };
    if !ok {
        let _ = Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", reveal))
            .spawn();
    }
}

pub fn get_monitor_wallpaper(
    mon_x: i32,
    mon_y: i32,
    mon_w: i32,
    mon_h: i32,
) -> (Option<String>, String) {
    let mut best_path: Option<String> = None;
    let mut fit = String::from("fill");

    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        if let Ok(dw) = CoCreateInstance::<_, IDesktopWallpaper>(&DesktopWallpaper, None, CLSCTX_ALL)
        {
            if let Ok(pos) = dw.GetPosition() {
                fit = match pos {
                    DWPOS_CENTER => "center",
                    DWPOS_TILE => "tile",
                    DWPOS_STRETCH => "stretch",
                    DWPOS_FIT => "fit",
                    DWPOS_SPAN => "span",
                    DWPOS_FILL | _ => "fill",
                }
                .into();
            }
            if let Ok(count) = dw.GetMonitorDevicePathCount() {
                let mut best_overlap: i64 = -1;
                let target_r = RECT {
                    left: mon_x,
                    top: mon_y,
                    right: mon_x + mon_w,
                    bottom: mon_y + mon_h,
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

    (best_path.or_else(get_wallpaper_path), fit)
}

pub fn get_wallpaper_path() -> Option<String> {
    let mut path = vec![0u16; 32768];
    let mut bytes = (path.len() * 2) as u32;
    unsafe {
        if RegGetValueW(
            HKEY_CURRENT_USER,
            &HSTRING::from(r"Control Panel\Desktop"),
            &HSTRING::from("WallPaper"),
            RRF_RT_REG_SZ,
            None,
            Some(path.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
        .is_ok()
        {
            let p = String::from_utf16_lossy(&path[..(bytes as usize / 2).saturating_sub(1)]);
            if Path::new(&p).is_file() {
                return Some(p);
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
        .creation_flags(0x08000000)
        .args(args)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn has_msix_context_menu() -> bool {
    Command::new("reg.exe")
        .creation_flags(0x08000000)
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

pub fn sync_context_menu_dedupe() {
    if !is_context_menu_registered() { return; }
    if !has_msix_context_menu() {
        let old = r"HKCU\Software\Classes\Directory\Background\shell\AuraFolders\shell\14_inbox";
        if run_reg(&["delete", old, "/f"]) { notify_shell(); }
    } else {
        let base = r"HKCU\Software\Classes\Directory\Background\shell\AuraFolders";
        // Hide the legacy Explorer verb so Win11 classic ("Show more options") never shows duplicates,
        // while keeping the key present so AuraFoldersMenu.dll's enabled() stays true.
        let _ = run_reg(&["add", base, "/v", "ProgrammaticAccessOnly", "/t", "REG_SZ", "/d", "", "/f"]);
        let _ = run_reg(&["delete", &format!(r"{}\shell", base), "/f"]);
        notify_shell();
    }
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
        let removed = run_reg(&["delete", base, "/f"]) || !is_context_menu_registered();
        notify_shell();
        return removed;
    }

    if has_msix_context_menu() {
        // When the Win11 MSIX IExplorerCommand extension is installed, keep this key as the toggle
        // with ProgrammaticAccessOnly so Explorer never renders a duplicate legacy entry.
        let ok = run_reg(&["add", base, "/v", "ProgrammaticAccessOnly", "/t", "REG_SZ", "/d", "", "/f"]);
        let _ = run_reg(&["delete", &format!(r"{}\shell", base), "/f"]);
        notify_shell();
        return ok;
    }

    let exe = match std::env::current_exe() {
        Ok(p) => p.to_string_lossy().to_string(),
        Err(_) => return false,
    };

    let _ = run_reg(&["delete", base, "/v", "ProgrammaticAccessOnly", "/f"]);
    let mut ok = run_reg(&[
        "add",
        base,
        "/v",
        "MUIVerb",
        "/t",
        "REG_SZ",
        "/d",
        "Aura",
        "/f",
    ]);
    ok &= run_reg(&[
        "add",
        base,
        "/v",
        "SubCommands",
        "/t",
        "REG_SZ",
        "/d",
        "",
        "/f",
    ]);

    let icon = format!("\"{}\",0", exe);
    ok &= run_reg(&["add", base, "/v", "Icon", "/t", "REG_SZ", "/d", &icon, "/f"]);
    // Retire only renamed Aura verbs from earlier installations.
    for old in ["05_gallery","06_controls","07_mail","08_settings","09_search","10_layouts","11_desktop","14_inbox"]{
        let _=run_reg(&["delete",&format!(r"{}\shell\{}",base,old),"/f"]);
    }
    let items = include!("../../shell/menu_items.rs");
    for (sub, label, act) in items {
        let key = format!(r"{}\shell\{}", base, sub);
        ok &= run_reg(&["add", &key, "/v", "Icon", "/t", "REG_SZ", "/d", &icon, "/f"]);
        let cmd_key = format!(r"{}\command", key);
        let cmd_val = format!("\"{}\" --action={}", exe, act);
        ok &= run_reg(&["add", &key, "/ve", "/t", "REG_SZ", "/d", label, "/f"]);
        ok &= run_reg(&["add", &cmd_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"]);
    }
    notify_shell();
    ok
}

fn notify_shell() {
    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
}

fn notify_shell_item(event: SHCNE_ID, path: &Path) {
    let wide = HSTRING::from(path.to_string_lossy().as_ref());
    unsafe {
        SHChangeNotify(
            event,
            SHCNF_PATHW | SHCNF_FLUSHNOWAIT,
            Some(wide.as_ptr().cast()),
            None,
        );
    }
}

fn exe_paths_match(target: &str, current_exe: &Path) -> bool {
    let t = target.trim().trim_matches('"');
    if t.is_empty() {
        return false;
    }
    let t_low = t.to_ascii_lowercase().replace('/', "\\");
    let e_low = current_exe
        .to_string_lossy()
        .to_ascii_lowercase()
        .replace('/', "\\");
    if t_low == e_low {
        return true;
    }
    if let (Ok(ct), Ok(ce)) = (std::fs::canonicalize(t), std::fs::canonicalize(current_exe)) {
        if ct.to_string_lossy().eq_ignore_ascii_case(&ce.to_string_lossy()) {
            return true;
        }
    }
    let tp = Path::new(&t_low);
    let ep = Path::new(&e_low);
    tp.file_name() == Some(std::ffi::OsStr::new("aura.exe"))
        && tp.parent().is_some()
        && tp.parent() == ep.parent()
}

fn collect_lnk_files(dir: &Path, max_depth: usize, out: &mut Vec<std::path::PathBuf>) {
    if max_depth == 0 || !dir.is_dir() {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if max_depth > 1 {
                collect_lnk_files(&p, max_depth - 1, out);
            }
        } else if p
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
        {
            out.push(p);
        }
    }
}

unsafe fn lnk_target_matches_exe(lnk_path: &Path, current_exe: &Path) -> bool {
    let Ok(link) = CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER)
    else {
        return false;
    };
    let Ok(persist) = link.cast::<IPersistFile>() else {
        return false;
    };
    let wide = HSTRING::from(lnk_path.to_string_lossy().as_ref());
    if persist.Load(&wide, STGM_READ).is_err() {
        return false;
    }
    let mut buf = [0u16; MAX_PATH as usize * 4];
    if link.GetPath(&mut buf, std::ptr::null_mut(), 0).is_err() {
        return false;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let target = String::from_utf16_lossy(&buf[..len]);
    exe_paths_match(&target, current_exe)
}

unsafe fn update_lnk_icon_if_needed(
    lnk_path: &Path,
    current_exe: &Path,
    ico_str: &str,
) -> bool {
    let Ok(link) = CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER)
    else {
        return false;
    };
    let Ok(persist) = link.cast::<IPersistFile>() else {
        return false;
    };
    let wide = HSTRING::from(lnk_path.to_string_lossy().as_ref());
    if persist.Load(&wide, STGM_READ).is_err() {
        return false;
    }
    let mut path_buf = [0u16; MAX_PATH as usize * 4];
    if link
        .GetPath(&mut path_buf, std::ptr::null_mut(), 0)
        .is_err()
    {
        return false;
    }
    let plen = path_buf
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(path_buf.len());
    let target = String::from_utf16_lossy(&path_buf[..plen]);
    if !exe_paths_match(&target, current_exe) {
        return false;
    }

    let mut icon_buf = [0u16; MAX_PATH as usize * 4];
    let mut idx = 0i32;
    if link.GetIconLocation(&mut icon_buf, &mut idx).is_ok() {
        let ilen = icon_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(icon_buf.len());
        let existing = String::from_utf16_lossy(&icon_buf[..ilen]);
        if idx == 0 && existing.trim().eq_ignore_ascii_case(ico_str.trim()) {
            return false;
        }
    }

    if persist.Load(&wide, STGM_READWRITE).is_err() {
        return false;
    }
    if link.SetIconLocation(&HSTRING::from(ico_str), 0).is_err() {
        return false;
    }
    if persist.Save(PCWSTR::null(), true).is_err() {
        return false;
    }
    notify_shell_item(SHCNE_UPDATEITEM, lnk_path);
    true
}

pub fn sync_aura_shortcut_icons(desktop_dir: &Path, ico_path: &Path) -> usize {
    let Ok(current_exe) = std::env::current_exe() else {
        return 0;
    };
    let ico_str = ico_path.to_string_lossy().into_owned();
    let mut candidates = Vec::new();
    collect_lnk_files(desktop_dir, 1, &mut candidates);
    if let Ok(appdata) = std::env::var("APPDATA") {
        let appdata_p = Path::new(&appdata);
        collect_lnk_files(
            &appdata_p.join(r"Microsoft\Windows\Start Menu\Programs"),
            2,
            &mut candidates,
        );
        collect_lnk_files(
            &appdata_p.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
            1,
            &mut candidates,
        );
    }
    if candidates.is_empty() {
        return 0;
    }

    let mut updated = 0usize;
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        for lnk in candidates {
            if update_lnk_icon_if_needed(&lnk, &current_exe, &ico_str) {
                updated += 1;
            }
        }
        if did_init {
            CoUninitialize();
        }
    }
    updated
}

pub fn sync_legacy_context_menu_icon(ico_path: &Path) {
    if !is_context_menu_registered() || has_msix_context_menu() {
        return;
    }
    let base = r"HKCU\Software\Classes\Directory\Background\shell\AuraFolders";
    let icon = format!("\"{}\",0", ico_path.to_string_lossy());
    let _ = run_reg(&["add", base, "/v", "Icon", "/t", "REG_SZ", "/d", &icon, "/f"]);
    let sub_root = format!(r"{}\shell", base);
    if let Ok(out) = Command::new("reg.exe")
        .creation_flags(0x08000000)
        .args(["query", &sub_root])
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let key = line.trim();
                if key.starts_with("HKEY_CURRENT_USER\\") {
                    let short = key.replacen("HKEY_CURRENT_USER\\", "HKCU\\", 1);
                    let _ = run_reg(&["add", &short, "/v", "Icon", "/t", "REG_SZ", "/d", &icon, "/f"]);
                }
            }
        }
    }
    notify_shell();
}

pub fn has_desktop_shortcut(desktop_dir: &Path) -> bool {
    let Ok(current_exe) = std::env::current_exe() else {
        return false;
    };
    let mut candidates = Vec::new();
    collect_lnk_files(desktop_dir, 1, &mut candidates);
    if candidates.is_empty() {
        return false;
    }
    let mut found = false;
    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        for lnk in candidates {
            if lnk_target_matches_exe(&lnk, &current_exe) {
                found = true;
                break;
            }
        }
        if did_init {
            CoUninitialize();
        }
    }
    found
}

pub fn set_desktop_shortcut(
    desktop_dir: &Path,
    enabled: bool,
    ico_path: Option<&Path>,
) -> bool {
    let Ok(current_exe) = std::env::current_exe() else {
        return false;
    };
    let mut candidates = Vec::new();
    collect_lnk_files(desktop_dir, 1, &mut candidates);

    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let did_init = hr.is_ok();
        let ok = if !enabled {
            let mut all_ok = true;
            for lnk in candidates {
                if lnk_target_matches_exe(&lnk, &current_exe) {
                    if std::fs::remove_file(&lnk).is_ok() {
                        notify_shell_item(SHCNE_DELETE, &lnk);
                    } else {
                        all_ok = false;
                    }
                }
            }
            all_ok
        } else {
            let mut existing = false;
            let ico_str = ico_path.map(|p| p.to_string_lossy().into_owned());
            for lnk in candidates {
                if lnk_target_matches_exe(&lnk, &current_exe) {
                    existing = true;
                    if let Some(ref ic) = ico_str {
                        let _ = update_lnk_icon_if_needed(&lnk, &current_exe, ic);
                    }
                }
            }
            if existing {
                true
            } else {
                let target_lnk = desktop_dir.join("Aura.lnk");
                let created = (|| -> windows::core::Result<()> {
                    let link: IShellLinkW =
                        CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                    link.SetPath(&HSTRING::from(current_exe.to_string_lossy().as_ref()))?;
                    if let Some(parent) = current_exe.parent() {
                        link.SetWorkingDirectory(&HSTRING::from(
                            parent.to_string_lossy().as_ref(),
                        ))?;
                    }
                    link.SetDescription(&HSTRING::from("Aura"))?;
                    if let Some(ref ic) = ico_str {
                        link.SetIconLocation(&HSTRING::from(ic.as_str()), 0)?;
                    } else {
                        link.SetIconLocation(
                            &HSTRING::from(current_exe.to_string_lossy().as_ref()),
                            0,
                        )?;
                    }
                    let persist: IPersistFile = link.cast()?;
                    persist.Save(&HSTRING::from(target_lnk.to_string_lossy().as_ref()), true)?;
                    Ok(())
                })()
                .is_ok();
                if created {
                    notify_shell_item(SHCNE_CREATE, &target_lnk);
                }
                created
            }
        };
        if did_init {
            CoUninitialize();
        }
        ok
    }
}

pub fn set_launch_at_login(enabled: bool) -> bool {
    let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    let _ = run_reg(&["delete", run_key, "/v", "AuraFolders", "/f"]);
    let _ = run_reg(&["delete", run_key, "/v", "Akane", "/f"]);
    if !enabled {
        return run_reg(&["delete", run_key, "/v", "Aura", "/f"])
            || !run_reg(&["query", run_key, "/v", "Aura"]);
    }
    if let Ok(exe) = std::env::current_exe() {
        let val = format!("\"{}\"", exe.to_string_lossy());
        return run_reg(&[
            "add",
            run_key,
            "/v",
            "Aura",
            "/t",
            "REG_SZ",
            "/d",
            &val,
            "/f",
        ]);
    }
    false
}

pub fn set_pinned(raw: isize, pinned: bool, modal_active: bool) {
    set_keep_bottom(pinned && !modal_active);
    unsafe {
        let owner = if pinned {
            GetShellWindow().0 as isize
        } else {
            0
        };
        SetWindowLongPtrW(HWND(raw as *mut _), GWLP_HWNDPARENT, owner);
    }
    if pinned && !modal_active {
        pin_bottom(raw);
    } else if !pinned {
        bring_top(raw);
    }
}

pub fn get_foreground_hwnd() -> isize {
    unsafe { GetForegroundWindow().0 as isize }
}

pub fn hwnd_pid(raw: isize) -> u32 {
    if raw == 0 {
        return 0;
    }
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(HWND(raw as *mut _), Some(&mut pid));
    }
    pid
}

fn class_name_of(hwnd: HWND) -> String {
    if hwnd.is_invalid() {
        return String::new();
    }
    let mut buf = [0u16; 128];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) } as usize;
    if len == 0 {
        String::new()
    } else {
        String::from_utf16_lossy(&buf[..len])
    }
}

pub fn is_desktop_hwnd(hwnd: HWND) -> bool {
    if hwnd.is_invalid() {
        return false;
    }
    let is_desk_cls = |cls: &str| {
        matches!(
            cls,
            "Progman" | "WorkerW" | "SHELLDLL_DefView" | "SysListView32"
        )
    };
    let cls = class_name_of(hwnd);
    if is_desk_cls(&cls) {
        return true;
    }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    root != hwnd && !root.is_invalid() && is_desk_cls(&class_name_of(root))
}

pub fn is_point_on_desktop(x: i32, y: i32) -> bool {
    unsafe { is_desktop_hwnd(WindowFromPoint(POINT { x, y })) }
}

pub fn is_point_on_hwnd(x: i32, y: i32, target_raw: isize) -> bool {
    if target_raw == 0 {
        return false;
    }
    let target = HWND(target_raw as *mut _);
    unsafe {
        let hit = WindowFromPoint(POINT { x, y });
        if hit.is_invalid() {
            return false;
        }
        hit == target || GetAncestor(hit, GA_ROOT) == target
    }
}

pub fn focus_desktop() {
    unsafe {
        let progman = GetShellWindow();
        if !progman.is_invalid() {
            let _ = SetForegroundWindow(progman);
        }
    }
}

pub fn restore_foreground_before_hide(ov_raw: isize, prev_raw: isize, from_tray: bool) {
    if get_foreground_hwnd() != ov_raw {
        return;
    }
    if get_cursor_pos().is_some_and(|(x, y)| is_point_on_desktop(x, y)) {
        focus_desktop();
        return;
    }
    if prev_raw != 0 && hwnd_pid(prev_raw) != std::process::id() {
        let prev = HWND(prev_raw as *mut _);
        unsafe {
            if IsWindowVisible(prev).as_bool() && !IsIconic(prev).as_bool() {
                let _ = SetForegroundWindow(prev);
                return;
            }
        }
    }
    if !from_tray {
        focus_desktop();
    }
}

pub fn passthrough_right_click_when_ready(main_raw: isize, cx: i32, cy: i32) {
    // Wait until physical right mouse button is released so we never fire a duplicate click while held.
    for _ in 0..20 {
        let down = unsafe { (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16 & 0x8000) != 0 };
        if !down {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    std::thread::sleep(std::time::Duration::from_millis(20));

    let on_desktop = is_point_on_desktop(cx, cy);
    let on_main = !on_desktop && main_raw != 0 && is_point_on_hwnd(cx, cy, main_raw);
    if !on_desktop && !on_main {
        return;
    }
    if on_desktop {
        focus_desktop();
        std::thread::sleep(std::time::Duration::from_millis(15));
    }

    let inputs = [
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dwFlags: MOUSEEVENTF_RIGHTDOWN,
                    ..Default::default()
                },
            },
        },
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dwFlags: MOUSEEVENTF_RIGHTUP,
                    ..Default::default()
                },
            },
        },
    ];
    unsafe {
        let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

// ==================== WINDOWS 11 SYSTEM TRAY INTERACTION HOOK ====================

const WM_USER_TRAYICON: u32 = 6002;

struct TrayMenuHookState {
    on_right_click: Box<dyn Fn(i32, i32) + Send + Sync>,
    on_left_click: Box<dyn Fn() + Send + Sync>,
}

static TRAY_ORIG_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static TRAY_HOOK_STATE: OnceLock<TrayMenuHookState> = OnceLock::new();
static TRAY_LAST_LEFT_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static TRAY_LAST_RIGHT_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Enable Windows 10/11 dark-mode theming for native Win32 popup menus (uxtheme ordinals 135 & 136).
pub fn enable_dark_menus() {
    unsafe {
        if let Ok(lib) = libloading::os::windows::Library::new("uxtheme.dll") {
            if let Ok(set_mode) = lib.get_ordinal::<unsafe extern "system" fn(i32) -> i32>(135) {
                // PreferredAppMode::AllowDark = 1
                let _ = set_mode(1);
            }
            if let Ok(flush) = lib.get_ordinal::<unsafe extern "system" fn()>(136) {
                flush();
            }
        }
    }
}

fn find_own_tray_hwnd() -> Option<HWND> {
    struct Search {
        pid: u32,
        found: isize,
    }
    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let s = &mut *(lparam.0 as *mut Search);
        let mut wpid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut wpid));
        if wpid == s.pid && class_name_of(hwnd) == "tray_icon_app" {
            s.found = hwnd.0 as isize;
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut search = Search {
        pid: std::process::id(),
        found: 0,
    };
    unsafe {
        let _ = EnumWindows(Some(visit), LPARAM((&mut search as *mut Search) as isize));
    }
    if search.found != 0 {
        Some(HWND(search.found as *mut _))
    } else {
        None
    }
}

unsafe extern "system" fn tray_menu_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_USER_TRAYICON {
        let ev = (lparam.0 as u32) & 0xFFFF;
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if ev == WM_RBUTTONUP || ev == WM_CONTEXTMENU {
            let prev = TRAY_LAST_RIGHT_MS.swap(now_ms, Ordering::SeqCst);
            if now_ms.saturating_sub(prev) > 220 {
                let (cx, cy) = get_cursor_pos().unwrap_or((0, 0));
                if let Some(hook) = TRAY_HOOK_STATE.get() {
                    (hook.on_right_click)(cx, cy);
                }
            }
            return LRESULT(0);
        }
        if ev == WM_LBUTTONUP {
            let prev = TRAY_LAST_LEFT_MS.swap(now_ms, Ordering::SeqCst);
            if now_ms.saturating_sub(prev) > 320 {
                if let Some(hook) = TRAY_HOOK_STATE.get() {
                    (hook.on_left_click)();
                }
            }
            return LRESULT(0);
        }
    }
    let orig = TRAY_ORIG_WNDPROC.load(Ordering::Relaxed);
    if orig != 0 {
        let proc_fn: unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT =
            std::mem::transmute(orig);
        CallWindowProcW(Some(proc_fn), hwnd, msg, wparam, lparam)
    } else {
        LRESULT(0)
    }
}

/// Subclasses Tauri's `tray_icon_app` HWND to route right-click and left-click tray events
/// reliably even inside Windows 11's overflow tray, and strips `WS_EX_NOACTIVATE` so
/// foreground handoff works smoothly when opening the Material 3 tray menu.
pub fn install_tray_menu_hook(
    on_right_click: impl Fn(i32, i32) + Send + Sync + 'static,
    on_left_click: impl Fn() + Send + Sync + 'static,
) -> bool {
    let _ = TRAY_HOOK_STATE.set(TrayMenuHookState {
        on_right_click: Box::new(on_right_click),
        on_left_click: Box::new(on_left_click),
    });
    let Some(hwnd) = find_own_tray_hwnd() else {
        return false;
    };
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next_ex = ex & !(WS_EX_NOACTIVATE.0 as isize);
        if next_ex != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
        }
        if TRAY_ORIG_WNDPROC.load(Ordering::Relaxed) == 0 {
            let prev = SetWindowLongPtrW(
                hwnd,
                GWLP_WNDPROC,
                tray_menu_wndproc as *const () as usize as isize,
            );
            if prev != 0 {
                TRAY_ORIG_WNDPROC.store(prev, Ordering::Relaxed);
            }
        }
    }
    true
}
