mod fields;
mod http;
mod oauth;
mod sync;
use crate::{storage, SharedRuntime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Condvar, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
pub(crate) use sync::mark_deletions;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::DialogExt;

type Result<T> = std::result::Result<T, String>;
const FILE: &str = "google-sync.bin";
#[derive(Default, Clone, Serialize, Deserialize)]
struct Config {
    client: String,
    secret: String,
    refresh: String,
    owner: String,
    email: String,
    #[serde(default)]
    name: String,
    can_events: bool,
    can_tasks: bool,
    #[serde(default)]
    can_mail: bool,
    events: bool,
    tasks: bool,
    paused: bool,
    #[serde(default)]
    initialized: [bool; 2],
    last: i64,
}
impl Config {
    fn active(&self) -> bool {
        !self.paused && !self.refresh.is_empty() && (self.events || self.tasks)
    }
    fn save(&self, dir: &Path) -> Result<()> {
        let raw = serde_json::to_string(self).map_err(|e| e.to_string())?;
        let sealed = storage::dpapi_protect(&raw, "Aura Google")?;
        storage::atomic_write(
            &dir.join(FILE),
            format!("{}{}", if self.active() { "1" } else { "0" }, sealed).as_bytes(),
        )
        .map_err(|e| e.to_string())
    }
    fn read(dir: &Path) -> Result<Self> {
        match fs::read_to_string(dir.join(FILE)) {
            Ok(sealed) => serde_json::from_str(&storage::dpapi_unprotect(
                sealed.get(1..).ok_or("Google 配置损坏")?,
            )?)
            .map_err(|_| "无法读取 Google 设置".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.to_string()),
        }
    }
    pub(super) fn effective_client(&self) -> Result<(String, String)> {
        if !self.client.is_empty() && !self.secret.is_empty() {
            return Ok((
                self.client.clone(),
                storage::dpapi_unprotect(&self.secret)?,
            ));
        }
        oauth::builtin_client().ok_or_else(|| "请先导入桌面应用客户端 JSON".into())
    }
    fn status(&self) -> Value {
        let s = SCHEDULE.lock().unwrap();
        let mail_mode = if self.email.is_empty() {
            ""
        } else {
            crate::mail::google_mail_link_state(&self.email)
        };
        let has_custom = !self.client.is_empty() && !self.secret.is_empty();
        let built_in = !has_custom && oauth::builtin_client().is_some();
        json!({"configured":has_custom || built_in,"builtIn":built_in,"email":self.email,"events":self.events,"tasks":self.tasks,
            "newEvents":!self.initialized[0], "newTasks":!self.initialized[1],
            "canEvents":self.can_events,"canTasks":self.can_tasks,"canMail":self.can_mail,
            "mailMode":mail_mode,"paused":self.paused,"last":self.last,
            "busy":s.busy,"error":s.error,"message":s.message})
    }
}

static OP: Mutex<()> = Mutex::new(());
static LINKS: AtomicBool = AtomicBool::new(false);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static WAKE: Condvar = Condvar::new();
struct Schedule {
    generation: u64,
    next: Option<Instant>,
    busy: bool,
    error: String,
    message: String,
}
static SCHEDULE: Mutex<Schedule> = Mutex::new(Schedule {
    generation: 0,
    next: None,
    busy: false,
    error: String::new(),
    message: String::new(),
});

pub fn refresh_mail_token(dir: &Path, refresh_token: &str) -> Result<(String, u64)> {
    let c = Config::read(dir)?;
    let (client_id, client_secret) = c.effective_client()?;
    oauth::refresh_access_token(&client_id, &client_secret, refresh_token)
}

pub fn has_links() -> bool {
    LINKS.load(Ordering::Acquire)
}
pub fn set_links(v: bool) {
    LINKS.store(v, Ordering::Release)
}
pub fn directory_guard() -> Result<MutexGuard<'static, ()>> {
    OP.try_lock()
        .map_err(|_| "Google 正在授权或同步，请稍后再试".into())
}
pub fn changed() {
    if !ACTIVE.load(Ordering::Acquire) {
        return;
    }
    let mut s = SCHEDULE.lock().unwrap();
    s.next = Some(Instant::now() + Duration::from_secs(2));
    WAKE.notify_all();
}
pub fn start(app: AppHandle, dir: PathBuf) {
    // The default path does not initialize networking, spawn a thread or start a timer.
    use std::io::Read;
    if !ACTIVE.load(Ordering::Acquire) {
        let mut flag = [0];
        if fs::File::open(dir.join(FILE))
            .and_then(|mut f| f.read_exact(&mut flag))
            .is_err()
            || flag != [b'1']
        {
            return;
        }
    }
    let c = Config::read(&dir).unwrap_or_default();
    schedule(app, dir, c);
}
fn schedule(app: AppHandle, dir: PathBuf, c: Config) {
    let generation = {
        let mut s = SCHEDULE.lock().unwrap();
        s.generation += 1;
        s.busy = false;
        s.error.clear();
        s.message.clear();
        s.next = Some(Instant::now());
        ACTIVE.store(c.active(), Ordering::Release);
        WAKE.notify_all();
        s.generation
    };
    if !c.active() {
        return;
    }
    std::thread::spawn(move || {
        let mut auth = sync::Session::default();
        let mut c = c;
        loop {
            {
                let mut s = SCHEDULE.lock().unwrap();
                loop {
                    if s.generation != generation {
                        return;
                    }
                    let wait = s.next.unwrap().saturating_duration_since(Instant::now());
                    if wait.is_zero() {
                        break;
                    }
                    s = WAKE.wait_timeout(s, wait).unwrap().0;
                }
            }
            let _lock = OP.lock().unwrap();
            {
                let mut s = SCHEDULE.lock().unwrap();
                if s.generation != generation {
                    return;
                }
                s.next = None;
                s.busy = true;
            }
            let _ = app.emit("aura://google-status", c.status());
            let result = auth.run(&c).and_then(|msg| {
                c.last = chrono::Utc::now().timestamp_millis();
                c.save(&dir)?;
                Ok(msg)
            });
            {
                let mut s = SCHEDULE.lock().unwrap();
                s.busy = false;
                s.error.clear();
                match result {
                    Ok(msg) => s.message = msg,
                    Err(e) => s.error = e,
                }
                if s.next.is_none() {
                    s.next = Some(Instant::now() + Duration::from_secs(300));
                }
            }
            let _ = app.emit("aura://google-status", c.status());
        }
    });
}

#[tauri::command]
pub async fn google_action(
    app: AppHandle,
    rt: State<'_, std::sync::Arc<SharedRuntime>>,
    action: String,
    options: Value,
) -> Result<Value> {
    if action == "cancel" {
        oauth::CANCEL.store(true, Ordering::Release);
        return Ok(Value::Null);
    }
    let runtime = rt.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if action == "status" {
            return Ok(Config::read(&runtime.data_dir())?.status());
        }
        let _lock = directory_guard()?;
        let dir = runtime.data_dir();
        let mut c = Config::read(&dir)?;
        let mut mail_notice: Option<String> = None;
        match action.as_str() {
            "import" => {
                if !c.owner.is_empty() {
                    return Err("请先断开当前账号".into());
                }
                let Some(file) = app
                    .dialog()
                    .file()
                    .set_title("Google 桌面客户端")
                    .add_filter("OAuth JSON", &["json"])
                    .blocking_pick_file()
                else {
                    return Ok(c.status());
                };
                let path = file.into_path().map_err(|e| e.to_string())?;
                if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 65536 {
                    return Err("客户端配置文件过大".into());
                }
                c = oauth::import(&fs::read(path).map_err(|e| e.to_string())?)?;
            }
            "login" => {
                oauth::CANCEL.store(false, Ordering::Release);
                let mail_grant = oauth::login(&mut c)?;
                if oauth::CANCEL.load(Ordering::Acquire) {
                    return Err("已取消登录".into());
                }
                c.save(&dir)?;
                if let Some(grant) = mail_grant {
                    match crate::mail::link_google_oauth_from_sync(
                        &grant.email,
                        &grant.name,
                        &grant.refresh_token,
                    ) {
                        Ok(msg) => mail_notice = Some(msg),
                        Err(e) => mail_notice = Some(format!("Gmail 接入失败：{e}")),
                    }
                }
            }
            "update" => {
                if c.refresh.is_empty() {
                    return Err("请先登录 Google".into());
                }
                if let Some(enable_mail) = options.get("mail").and_then(|v| v.as_bool()) {
                    if enable_mail {
                        if !c.can_mail {
                            return Err("尚未授予 Gmail 权限，请点击「重新授权」".into());
                        }
                        let refresh = storage::dpapi_unprotect(&c.refresh)?;
                        mail_notice = Some(crate::mail::link_google_oauth_from_sync(
                            &c.email, &c.name, &refresh,
                        )?);
                    } else {
                        crate::mail::unlink_google_oauth(&c.email);
                    }
                }
                if options.get("events").is_some()
                    || options.get("tasks").is_some()
                    || options.get("paused").is_some()
                {
                    c.events = c.can_events && options["events"] == true;
                    c.tasks = c.can_tasks && options["tasks"] == true;
                    c.paused = options["paused"] == true;
                    if c.active() {
                        sync::enable(&c, options["upload"] == true)?;
                        c.initialized[0] |= c.events;
                        c.initialized[1] |= c.tasks;
                    }
                }
            }
            "sync" if c.active() => {
                SCHEDULE.lock().unwrap().next = Some(Instant::now());
                WAKE.notify_all();
                return Ok(c.status());
            }
            "disconnect" => {
                if !c.email.is_empty() {
                    crate::mail::unlink_google_oauth(&c.email);
                }
                c = Config {
                    initialized: c.initialized,
                    client: c.client,
                    secret: c.secret,
                    ..Default::default()
                };
            }
            _ => return Err("请先开启同步".into()),
        }
        c.save(&dir)?;
        schedule(app.clone(), dir, c.clone());
        if let Some(msg) = mail_notice {
            SCHEDULE.lock().unwrap().message = msg;
        }
        let status = c.status();
        let _ = app.emit("aura://google-status", &status);
        Ok(status)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[test]
#[ignore = "Manual local provisioning: explicit file and destination required"]
fn provision_local_client() {
    let dir = PathBuf::from(std::env::var_os("AURA_PROVISION_DIR").unwrap());
    let path = PathBuf::from(std::env::var_os("AURA_PROVISION_CLIENT").unwrap());
    assert!(dir.is_absolute() && path.is_absolute() && !dir.join(FILE).exists());
    let c = oauth::import(&fs::read(path).unwrap()).unwrap();
    c.save(&dir).unwrap();
    let saved = Config::read(&dir).unwrap();
    assert!(saved.client == c.client && !saved.active() && saved.refresh.is_empty());
    assert!(storage::dpapi_unprotect(&saved.secret).is_ok());
}

#[cfg(test)]
#[test]
#[ignore = "Manual local build helper: exports only OAuth desktop app id/secret from local google-sync.bin to gitignored build file"]
fn export_local_client_for_build() {
    let dir = PathBuf::from(std::env::var_os("AURA_EXPORT_SOURCE_DIR").unwrap());
    let out = PathBuf::from(std::env::var_os("AURA_EXPORT_OUT").unwrap());
    let c = Config::read(&dir).unwrap();
    let (id, secret) = c.effective_client().unwrap();
    assert!(id.ends_with(".apps.googleusercontent.com") && !secret.is_empty());
    let payload = serde_json::json!({
        "installed": {
            "client_id": id,
            "client_secret": secret,
        }
    });
    fs::write(&out, serde_json::to_string_pretty(&payload).unwrap()).unwrap();
    println!("Exported local Google OAuth desktop client for build.");
}

#[cfg(test)]
#[test]
fn disabled_config_never_starts_sync_or_exposes_secrets() {
    let mut c = Config::default();
    assert!(!c.active());
    c.refresh = "fake-refresh".into();
    c.secret = "fake-client-secret".into();
    assert!(!c.active());
    c.tasks = true;
    assert!(c.active());
    c.paused = true;
    assert!(!c.active());
    assert!(!c.status().to_string().contains("fake-"));
    assert!(sync::Session::default().run(&c).is_err());
}
