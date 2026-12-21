//! Bind Explorer drops after WebView2 has created its actual child windows.
use super::{FileDropPayload, SharedRuntime};
use std::{
    cell::{Cell, RefCell},
    sync::Arc,
};
use tauri::{AppHandle, Emitter, Manager};
use windows_core::{implement, Ref, Result, BOOL};
use winole::Win32::{
    Foundation::{HWND, LPARAM, POINT, POINTL},
    Graphics::Gdi::ScreenToClient,
    System::{
        Com::{CoTaskMemFree, IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
        Ole::{
            IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop,
            CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
        },
        SystemServices::MODIFIERKEYS_FLAGS,
    },
    UI::{
        Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
        Input::KeyboardAndMouse::{EnableWindow, IsWindowEnabled},
        Shell::{
            DragQueryFileW, IShellItemArray, SHCreateShellItemArrayFromDataObject, HDROP,
            SIGDN_FILESYSPATH,
        },
        WindowsAndMessaging::{
            EnumChildWindows, GetClassNameW, GetParent, GetWindowThreadProcessId,
            EVENT_SYSTEM_CAPTUREEND, EVENT_SYSTEM_CAPTURESTART, WINEVENT_OUTOFCONTEXT,
            WINEVENT_SKIPOWNPROCESS,
        },
    },
};

thread_local! {
    static CAPTURE_HOOK: Cell<HWINEVENTHOOK> = Cell::new(HWINEVENTHOOK::default());
    static WEBVIEW: Cell<HWND> = Cell::new(HWND::default());
    static CAPTURE: Cell<HWND> = Cell::new(HWND::default());
    static REGISTERED: RefCell<Vec<HWND>> = const { RefCell::new(Vec::new()) };
}

fn class_is(hwnd: HWND, expected: &str) -> bool {
    let mut buf = [0; 64];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) } as usize;
    len > 0 && buf[..len].iter().copied().eq(expected.encode_utf16())
}

fn restore_input() {
    if !CAPTURE.replace(HWND::default()).is_invalid() {
        let webview = WEBVIEW.get();
        if class_is(webview, "WRY_WEBVIEW") {
            unsafe {
                let _ = EnableWindow(webview, true);
            }
        }
    }
}

// OLE captures the pointer in its own helper window. WebView2's cross-process
// renderer otherwise wins WindowFromPoint and rejects the file before DragEnter.
// Only suspend our child window for that capture, never an Explorer window.
unsafe extern "system" fn capture_event(
    _: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    if event == EVENT_SYSTEM_CAPTUREEND {
        if CAPTURE.get() == hwnd {
            restore_input();
        }
        return;
    }
    if !CAPTURE.get().is_invalid() {
        restore_input();
    }
    if !class_is(hwnd, "CLIPBRDWNDCLASS") {
        return;
    }
    let child = WEBVIEW.get();
    if class_is(child, "WRY_WEBVIEW") && IsWindowEnabled(child).as_bool() {
        CAPTURE.set(hwnd);
        let _ = EnableWindow(child, false);
    }
}

unsafe extern "system" fn collect(hwnd: HWND, param: LPARAM) -> BOOL {
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == std::process::id() {
        (*(param.0 as *mut Vec<HWND>)).push(hwnd);
    }
    BOOL(1)
}

pub fn install(app: AppHandle) {
    uninstall();
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(main) = win.hwnd() else { return };
    let mut windows = vec![main];
    unsafe {
        let _ = EnumChildWindows(
            Some(main),
            Some(collect),
            LPARAM((&mut windows as *mut Vec<HWND>) as isize),
        );
        for hwnd in windows {
            if GetParent(hwnd).ok() == Some(main) && class_is(hwnd, "WRY_WEBVIEW") {
                WEBVIEW.set(hwnd);
            }
            let target: IDropTarget = ExplorerDrop {
                main,
                app: app.clone(),
                paths: RefCell::new(Vec::new()),
            }
            .into();
            let _ = RevokeDragDrop(hwnd);
            if RegisterDragDrop(hwnd, &target).is_ok() {
                REGISTERED.with(|list| list.borrow_mut().push(hwnd));
            }
        }
        if !WEBVIEW.get().is_invalid() && REGISTERED.with(|list| list.borrow().contains(&main)) {
            CAPTURE_HOOK.set(SetWinEventHook(
                EVENT_SYSTEM_CAPTURESTART,
                EVENT_SYSTEM_CAPTUREEND,
                None,
                Some(capture_event),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            ));
        }
    }
}

pub fn uninstall() {
    let hook = CAPTURE_HOOK.replace(HWINEVENTHOOK::default());
    if !hook.is_invalid() {
        unsafe {
            let _ = UnhookWinEvent(hook);
        }
    }
    restore_input();
    WEBVIEW.set(HWND::default());
    REGISTERED.with(|list| {
        for hwnd in list.borrow_mut().drain(..) {
            unsafe {
                let _ = RevokeDragDrop(hwnd);
            }
        }
    });
}

fn paths_from(data: Ref<'_, IDataObject>) -> Vec<String> {
    let Some(data) = data.as_ref() else {
        return vec![];
    };
    let mut paths = Vec::new();
    unsafe {
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
            ..Default::default()
        };
        if let Ok(mut medium) = data.GetData(&format) {
            let files = HDROP(medium.u.hGlobal.0);
            for index in 0..DragQueryFileW(files, u32::MAX, None) {
                let n = DragQueryFileW(files, index, None);
                let mut buf = vec![0; n as usize + 1];
                let len = DragQueryFileW(files, index, Some(&mut buf));
                if len > 0 {
                    paths.push(String::from_utf16_lossy(&buf[..len as usize]));
                }
            }
            ReleaseStgMedium(&mut medium);
        }
        if paths.is_empty() {
            if let Ok(array) = SHCreateShellItemArrayFromDataObject::<_, IShellItemArray>(data) {
                for index in 0..array.GetCount().unwrap_or(0) {
                    if let Ok(name) = array
                        .GetItemAt(index)
                        .and_then(|i| i.GetDisplayName(SIGDN_FILESYSPATH))
                    {
                        paths.push(String::from_utf16_lossy(name.as_wide()));
                        CoTaskMemFree(Some(name.0.cast()));
                    }
                }
            }
        }
    }
    paths
}

#[implement(IDropTarget)]
struct ExplorerDrop {
    main: HWND,
    app: AppHandle,
    paths: RefCell<Vec<String>>,
}

impl ExplorerDrop {
    fn send(&self, phase: &'static str, point: &POINTL, effect: *mut DROPEFFECT) {
        let mut pos = POINT {
            x: point.x,
            y: point.y,
        };
        let rt = self.app.state::<Arc<SharedRuntime>>();
        let valid = unsafe { ScreenToClient(self.main, &mut pos).as_bool() };
        let (x, y) = (pos.x as f64, pos.y as f64);
        let accepted = valid
            && !self.paths.borrow().is_empty()
            && (rt.modal_active.load(std::sync::atomic::Ordering::SeqCst)
                || rt.hit_rects.lock().unwrap().iter().any(|r| {
                    x >= r.x - 6.0
                        && y >= r.y - 6.0
                        && x <= r.x + r.width + 6.0
                        && y <= r.y + r.height + 6.0
                }));
        if !effect.is_null() {
            unsafe {
                *effect = if accepted {
                    DROPEFFECT_COPY
                } else {
                    DROPEFFECT_NONE
                };
            }
        }
        let paths = if phase == "drop" {
            self.paths.take()
        } else {
            Vec::new()
        };
        let _ = self.app.emit(
            "aura://file-drop",
            FileDropPayload {
                phase: if accepted { phase } else { "leave" },
                paths,
                x,
                y,
            },
        );
    }
}

#[allow(non_snake_case)]
impl IDropTarget_Impl for ExplorerDrop_Impl {
    fn DragEnter(
        &self,
        data: Ref<'_, IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        p: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        self.paths.replace(paths_from(data));
        self.send("over", p, effect);
        Ok(())
    }
    fn DragOver(&self, _: MODIFIERKEYS_FLAGS, p: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        self.send("over", p, effect);
        Ok(())
    }
    fn DragLeave(&self) -> Result<()> {
        self.paths.take();
        self.send("leave", &POINTL::default(), std::ptr::null_mut());
        Ok(())
    }
    fn Drop(
        &self,
        data: Ref<'_, IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        p: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        if self.paths.borrow().is_empty() {
            self.paths.replace(paths_from(data));
        }
        self.send("drop", p, effect);
        Ok(())
    }
}
