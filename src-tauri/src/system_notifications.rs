//! Read-only snapshots plus optional, session-scoped Windows change events.
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, WebviewWindow};
use winole::Foundation::TypedEventHandler;
use winole::UI::Notifications::UserNotificationChangedEventArgs;
use winole::{
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    UI::Notifications::{
        Management::{
            UserNotificationListener as Listener, UserNotificationListenerAccessStatus as Access,
        },
        NotificationKinds, UserNotification,
    },
};
const DENIED: &str = "Windows 未授权通知访问，请在系统设置中允许应用访问通知";

// No toast contents leave Windows until the user views the notification center.
struct Subscription {
    listener: Listener,
    token: Option<i64>,
    owns_quiet: bool,
    stop: Option<std::sync::mpsc::Sender<()>>,
}
static LIVE: Mutex<Option<Subscription>> = Mutex::new(None);

impl Drop for Subscription {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(token) = self.token.take() {
            let _ = self.listener.RemoveNotificationChanged(token);
        }
        if self.owns_quiet {
            let _ = crate::widgets::notification_quiet(false);
        }
    }
}
pub fn shutdown() {
    LIVE.lock().unwrap().take();
}

fn changed(app: &AppHandle) {
    let _ = app.emit_to("main", "aura://toast-change", ());
}

// Some unpackaged Windows builds allow reads but return ERROR_NOT_FOUND on
// NotificationChanged. In that case compare IDs only; never copy message text.
fn signature(listener: &Listener) -> windows_core::Result<Vec<(u32, i64)>> {
    let list = listener
        .GetNotificationsAsync(NotificationKinds::Toast)?
        .join()?;
    let mut ids: Vec<_> = list
        .into_iter()
        .filter_map(|n| Some((n.Id().ok()?, n.CreationTime().ok()?.UniversalTime)))
        .collect();
    ids.sort_unstable();
    Ok(ids)
}
fn fallback(app: AppHandle, listener: Listener) -> Result<std::sync::mpsc::Sender<()>, String> {
    use std::sync::mpsc::{channel, RecvTimeoutError};
    let (tx, rx) = channel();
    std::thread::Builder::new()
        .name("aura-notification-delta".into())
        .spawn(move || {
            let Ok(_apt) = Apartment::init() else { return };
            let mut previous = None;
            let mut failures = 0u32;
            loop {
                if listener.GetAccessStatus().ok() != Some(Access::Allowed) {
                    break;
                }
                match signature(&listener) {
                    Ok(ids) => {
                        failures = 0;
                        if previous.as_ref().is_some_and(|old| old != &ids) {
                            changed(&app);
                        }
                        previous = Some(ids);
                    }
                    Err(_) => {
                        failures += 1;
                        if failures >= 3 {
                            break;
                        }
                    }
                }
                let delay = std::time::Duration::from_millis(2500 << failures);
                if rx.recv_timeout(delay) != Err(RecvTimeoutError::Timeout) {
                    return;
                }
            }
            let mut guard = LIVE.lock().unwrap();
            if rx.try_recv() == Err(std::sync::mpsc::TryRecvError::Empty) {
                guard.take();
                let _ = app.emit_to("main", "aura://toast-stopped", ());
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(tx)
}

#[tauri::command]
pub async fn live_notifications(
    app: AppHandle,
    window: WebviewWindow,
    action: String,
) -> Result<String, String> {
    if window.label() != "main" || (action == "enable" && !window.is_visible().unwrap_or(false)) {
        return Err("请打开通知中心".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _apt = Apartment::init()?;
        let mut guard = LIVE.lock().unwrap();
        match action.as_str() {
            "enable" if guard.is_none() => {
                let listener = Listener::Current().map_err(failure)?;
                if listener.GetAccessStatus().map_err(failure)? != Access::Allowed {
                    return Err(DENIED.into());
                }
                let events = app.clone();
                let handler = TypedEventHandler::<Listener, UserNotificationChangedEventArgs>::new(
                    move |_, _| {
                        changed(&events);
                        Ok(())
                    },
                );
                let token = listener.NotificationChanged(&handler).ok();
                let stop = if token.is_none() {
                    Some(fallback(app.clone(), listener.clone())?)
                } else {
                    None
                };
                let mut sub = Subscription {
                    listener,
                    token,
                    owns_quiet: false,
                    stop,
                };
                sub.owns_quiet = crate::widgets::notification_quiet(true)?;
                *guard = Some(sub);
            }
            "disable" => {
                guard.take();
            }
            "status" | "enable" => {}
            _ => return Err("无效的通知操作".into()),
        }
        Ok(match guard.as_ref() {
            Some(s) if s.token.is_some() => "events",
            Some(_) => "refresh",
            None => "off",
        }
        .into())
    })
    .await
    .map_err(|e| e.to_string())?
}
fn failure(e: windows_core::Error) -> String {
    format!("Windows 通知接口不可用（0x{:08X}）", e.code().0 as u32)
}

struct Apartment;
#[cfg(test)]
#[test]
#[ignore = "Checks OS support without requesting access, reading messages or changing quiet hours"]
fn check_windows_support() {
    let _apt = Apartment::init().unwrap();
    let listener = Listener::Current().unwrap();
    println!("access={:?}", listener.GetAccessStatus());
    let handler =
        TypedEventHandler::<Listener, UserNotificationChangedEventArgs>::new(|_, _| Ok(()));
    match listener.NotificationChanged(&handler) {
        Ok(token) => {
            listener.RemoveNotificationChanged(token).unwrap();
            println!("events supported");
        }
        Err(e) => println!("event registration unavailable: {}", failure(e)),
    }
}
impl Apartment {
    fn init() -> Result<Self, String> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(failure)?;
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

#[derive(Serialize)]
pub struct Toast {
    id: String,
    app: String,
    title: String,
    detail: String,
    time: i64,
}
fn extract(n: &UserNotification) -> Option<Toast> {
    let info = n.AppInfo().ok();
    let aumid = info
        .as_ref()
        .and_then(|v| v.AppUserModelId().ok())
        .unwrap_or_default()
        .to_string_lossy();
    if aumid.eq_ignore_ascii_case(crate::notify::AUMID)
        || aumid.starts_with("AuraFolders.DesktopMenu_")
    {
        return None;
    }
    let app = info
        .and_then(|v| v.DisplayInfo().ok()?.DisplayName().ok())
        .map(|v| v.to_string_lossy())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| {
            if aumid.is_empty() {
                "Windows".into()
            } else {
                aumid
            }
        });
    let ticks = n.CreationTime().ok()?.UniversalTime;
    let id = format!("win-{}-{ticks}", n.Id().ok()?);
    let visual = n.Notification().ok()?.Visual().ok()?;
    let binding = visual
        .GetBinding(&"ToastGeneric".into())
        .or_else(|_| visual.Bindings()?.GetAt(0))
        .ok()?;
    let mut text = binding
        .GetTextElements()
        .ok()?
        .into_iter()
        .take(8)
        .filter_map(|t| {
            t.Text().ok().map(|v| {
                v.to_string_lossy()
                    .trim()
                    .chars()
                    .take(500)
                    .collect::<String>()
            })
        })
        .filter(|s| !s.is_empty());
    let title = text.next().unwrap_or_else(|| app.clone());
    Some(Toast {
        id,
        app,
        title,
        detail: text.collect::<Vec<_>>().join("\n"),
        time: ticks / 10000 - 11644473600000,
    })
}

#[tauri::command]
pub async fn read_windows_notifications(
    window: WebviewWindow,
    app: AppHandle,
    request_access: bool,
) -> Result<Vec<Toast>, String> {
    if window.label() != "main"
        || (request_access && !window.is_visible().unwrap_or(false))
        || (!request_access && LIVE.lock().unwrap().is_none())
    {
        return Err("请在通知中心手动获取".into());
    }
    // Permission prompts need the UI thread. Background refreshes never prompt
    // or marshal work onto the desktop event loop.
    let permission = if request_access {
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let result = Listener::Current().and_then(|listener| {
                if listener.GetAccessStatus()? == Access::Allowed {
                    Ok(None)
                } else {
                    listener.RequestAccessAsync().map(Some)
                }
            });
            let _ = tx.send(result.map_err(failure));
        })
        .map_err(|e| e.to_string())?;
        Some(rx)
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _apt = Apartment::init()?;
        if let Some(rx) = permission {
            if let Some(request) = rx.recv().map_err(|_| "无法获取通知授权")?? {
                if request.join().map_err(failure)? != Access::Allowed {
                    return Err(DENIED.into());
                }
            }
        }
        let listener = Listener::Current().map_err(failure)?;
        if listener.GetAccessStatus().map_err(failure)? != Access::Allowed {
            return Err(DENIED.into());
        }
        let list = listener
            .GetNotificationsAsync(NotificationKinds::Toast)
            .map_err(failure)?
            .join()
            .map_err(failure)?;
        let mut rows: Vec<_> = list.into_iter().filter_map(|v| extract(&v)).collect();
        rows.sort_by_key(|v| std::cmp::Reverse(v.time));
        rows.truncate(100);
        Ok(rows)
    })
    .await
    .map_err(|e| e.to_string())?
}
