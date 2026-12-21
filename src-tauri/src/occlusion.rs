// Desktop occlusion is a rendering hint only. Never hide, resize or reorder a window here.
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows::Win32::{
    Foundation::{BOOL, HWND, LPARAM, RECT},
    Graphics::{
        Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
        Gdi::{GetWindowRgnBox, SIMPLEREGION},
    },
    UI::WindowsAndMessaging::*,
};
use winole::Win32::UI::{
    Accessibility::{SetWinEventHook, HWINEVENTHOOK},
    WindowsAndMessaging as events,
};

static SIGNAL: OnceLock<mpsc::SyncSender<()>> = OnceLock::new();
#[derive(Default)]
struct Targets {
    revision: u64,
    origin: (i32, i32),
    displays: Vec<(String, RECT)>,
    cards: Vec<(String, RECT)>,
}
static SCREENS: std::sync::LazyLock<Mutex<Targets>> =
    std::sync::LazyLock::new(|| Mutex::new(Targets::default()));

fn signal() {
    if let Some(tx) = SIGNAL.get() {
        let _ = tx.try_send(());
    }
}

pub fn update(screens: Vec<(String, RECT)>, x: i32, y: i32) {
    let mut state = SCREENS.lock().unwrap();
    state.revision += 1;
    state.origin = (x, y);
    state.displays = screens;
    signal();
}

// Card positions are physical pixels relative to the virtual desktop.
// Round outwards so a visible sliver never counts as covered.
pub fn update_cards(rects: &[crate::Rect]) {
    let cards: Vec<_> = rects.iter().filter_map(|r| {
        let id = r.animation_id.as_ref()?;
        Some((format!("card:{id}"), RECT {
            left: r.x.floor() as i32,
            top: r.y.floor() as i32,
            right: (r.x + r.width).ceil() as i32,
            bottom: (r.y + r.height).ceil() as i32,
        }))
    }).collect();
    let mut state = SCREENS.lock().unwrap();
    if state.cards == cards { return; }
    state.cards = cards;
    state.revision += 1;
    signal();
}

fn covers(frame: RECT, area: RECT) -> bool {
    area.right > area.left
        && area.bottom > area.top
        && frame.left <= area.left
        && frame.top <= area.top
        && frame.right >= area.right
        && frame.bottom >= area.bottom
}

struct Scan {
    desktop: isize,
    areas: Vec<(String, RECT)>,
    covered: Vec<String>,
}

unsafe extern "system" fn visit(hwnd: HWND, param: LPARAM) -> BOOL {
    let scan = &mut *(param.0 as *mut Scan);
    if hwnd.0 as isize == scan.desktop || scan.areas.is_empty() {
        return BOOL(0);
    }
    if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
        return BOOL(1);
    }
    let mut bounds = RECT::default();
    if GetWindowRect(hwnd, &mut bounds).is_err()
        || !scan.areas.iter().any(|(_, area)| covers(bounds, *area))
    {
        return BOOL(1);
    }

    let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
    if style & (WS_EX_LAYERED | WS_EX_TRANSPARENT).0 != 0
        || crate::win32::hwnd_pid(hwnd.0 as isize) == std::process::id()
        || crate::win32::is_desktop_hwnd(hwnd)
    {
        return BOOL(1);
    }
    let mut cloaked = 0u32;
    let mut frame = RECT::default();
    if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4).is_err()
        || cloaked != 0
        || DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut frame as *mut RECT).cast(),
            std::mem::size_of::<RECT>() as u32,
        )
        .is_err()
    {
        return BOOL(1);
    }
    // A shaped window can have holes. A missing region (0) means the default rectangle.
    let mut region = RECT::default();
    let kind = GetWindowRgnBox(hwnd, &mut region);
    if kind.0 != 0 {
        if kind != SIMPLEREGION {
            return BOOL(1);
        }
        frame.left = frame.left.max(bounds.left + region.left);
        frame.top = frame.top.max(bounds.top + region.top);
        frame.right = frame.right.min(bounds.left + region.right);
        frame.bottom = frame.bottom.min(bounds.top + region.bottom);
    }
    // Once fully covered, an area cannot affect any lower window in this scan.
    // Move the id into the result and avoid further DWM queries for that area.
    let mut i = 0;
    while i < scan.areas.len() {
        if covers(frame, scan.areas[i].1) {
            scan.covered.push(scan.areas.swap_remove(i).0);
        } else {
            i += 1;
        }
    }
    BOOL(1)
}

unsafe extern "system" fn changed(
    _: HWINEVENTHOOK,
    event: u32,
    hwnd: winole::Win32::Foundation::HWND,
    object: i32,
    child: i32,
    _: u32,
    _: u32,
) {
    if event >= events::EVENT_OBJECT_CREATE {
        if object != 0 || child != 0 {
            return;
        }
        if event == events::EVENT_OBJECT_LOCATIONCHANGE {
            let target = HWND(hwnd.0);
            if (GetWindowLongPtrW(target, GWL_STYLE) as u32 & WS_CHILD.0 != 0)
                || !IsWindowVisible(target).as_bool()
            {
                return;
            }
        }
    }
    signal();
}

// Install on Tauri's message-loop thread. Hooks are process-lifetime and out of context.
pub fn start(app: AppHandle, desktop: isize) {
    let (tx, rx) = mpsc::sync_channel(1);
    if SIGNAL.set(tx).is_err() {
        return;
    }
    for (first, last) in [
        (
            events::EVENT_SYSTEM_FOREGROUND,
            events::EVENT_SYSTEM_FOREGROUND,
        ),
        (
            events::EVENT_SYSTEM_MINIMIZESTART,
            events::EVENT_SYSTEM_MINIMIZEEND,
        ),
        (events::EVENT_OBJECT_DESTROY, events::EVENT_OBJECT_HIDE),
        (
            events::EVENT_OBJECT_LOCATIONCHANGE,
            events::EVENT_OBJECT_LOCATIONCHANGE,
        ),
        (events::EVENT_OBJECT_CLOAKED, events::EVENT_OBJECT_UNCLOAKED),
        (
            events::EVENT_SYSTEM_MOVESIZEEND,
            events::EVENT_SYSTEM_MOVESIZEEND,
        ),
    ] {
        unsafe {
            SetWinEventHook(
                first,
                last,
                None,
                Some(changed),
                0,
                0,
                events::WINEVENT_OUTOFCONTEXT | events::WINEVENT_SKIPOWNPROCESS,
            );
        }
    }
    std::thread::spawn(move || {
        let mut previous = (0, Vec::<String>::new());
        let mut settle = false;
        loop {
            // Recheck once after DWM transitions. Slow fallback handles missed shell events.
            let timeout = if settle {
                Duration::from_millis(350)
            } else {
                Duration::from_secs(5)
            };
            settle = rx.recv_timeout(timeout).is_ok();
            let (revision, areas) = {
                let state = SCREENS.lock().unwrap();
                let mut areas = state.displays.clone();
                let (x, y) = state.origin;
                areas.extend(state.cards.iter().map(|(id, r)| (id.clone(), RECT {
                    left: r.left.saturating_add(x), top: r.top.saturating_add(y),
                    right: r.right.saturating_add(x), bottom: r.bottom.saturating_add(y),
                })));
                (state.revision, areas)
            };
            if areas.is_empty() {
                continue;
            }
            let mut scan = Scan {
                desktop,
                areas,
                covered: Vec::new(),
            };
            unsafe {
                let _ = EnumWindows(Some(visit), LPARAM((&mut scan as *mut Scan) as isize));
            }
            scan.covered.sort();
            if revision != previous.0 || scan.covered != previous.1 {
                if app
                    .emit_to("main", "aura://covered-displays", &scan.covered)
                    .is_ok()
                {
                    previous = (revision, scan.covered);
                }
            }
            // Bound work during live resize, without delaying the first wake.
            std::thread::sleep(Duration::from_millis(60));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn physical_work_areas_are_independent() {
        let left = RECT {
            left: -2560,
            top: 0,
            right: 0,
            bottom: 1368,
        };
        let right = RECT {
            left: 0,
            top: 0,
            right: 2560,
            bottom: 1380,
        };
        for frame in [
            right,
            RECT {
                bottom: 1440,
                ..right
            },
            RECT {
                left: -8,
                top: -8,
                right: 2568,
                bottom: 1388,
            },
        ] {
            assert!(covers(frame, right));
            assert!(!covers(frame, left));
        }
        assert!(covers(left, left));
        assert!(!covers(RECT { top: 1, ..left }, left));
        let span = RECT {
            left: -2560,
            ..right
        };
        assert!(covers(span, left) && covers(span, right));
    }
}
