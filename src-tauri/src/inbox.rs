use super::*;
use tauri::Manager;

static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());
const FILE: &str = "notifications.bin";
pub fn init(app: AppHandle) {
    let _ = APP.set(app);
}

#[derive(Serialize, Deserialize)]
pub struct Entry {
    id: String,
    kind: String,
    title: String,
    detail: String,
    time: i64,
    read: bool,
}
impl Entry {
    fn new(kind: &str, title: &str, detail: &str) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            kind: kind.into(),
            title: title.chars().take(200).collect(),
            detail: detail.chars().take(500).collect(),
            time: chrono::Utc::now().timestamp_millis(),
            read: false,
        }
    }
}
fn update(dir: &Path, op: &str, id: &str, add: Option<Entry>) -> Result<Vec<Entry>, String> {
    let _guard = LOCK.lock().map_err(|_| "通知中心暂不可用")?;
    let file = dir.join(FILE);
    let mut list: Vec<Entry> = match fs::read_to_string(&file) {
        Ok(s) => {
            serde_json::from_str(&storage::dpapi_unprotect(&s)?).map_err(|_| "通知记录损坏")?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(e) => return Err(e.to_string()),
    };
    match op {
        "list" => return Ok(list),
        "remove" => list.retain(|v| v.id != id),
        "clear" => list.retain(|v| !v.read),
        "read" => {
            for v in &mut list {
                if id.is_empty() || v.id == id {
                    v.read = true
                }
            }
        }
        "unread" => {
            for v in &mut list {
                if v.id == id {
                    v.read = false
                }
            }
        }
        "add" => {
            let v = add.ok_or("无效的通知")?;
            if list.first().is_some_and(|p| {
                p.kind == v.kind
                    && p.title == v.title
                    && p.detail == v.detail
                    && v.time - p.time < 3000
            }) {
                return Ok(list);
            }
            list.insert(0, v);
            list.truncate(100);
        }
        _ => return Err("未知的通知操作".into()),
    }
    let raw = serde_json::to_string(&list).map_err(|e| e.to_string())?;
    storage::atomic_write(
        &file,
        storage::dpapi_protect(&raw, "Aura notifications")?.as_bytes(),
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}
pub fn push(kind: &str, title: &str, detail: &str) {
    if let Some(app) = APP.get() {
        let dir = app.state::<Arc<SharedRuntime>>().data_dir();
        if let Ok(list) = update(&dir, "add", "", Some(Entry::new(kind, title, detail))) {
            emit_count(app, &list);
            let _ = app.emit_to("overlay", "aura://inbox-changed", ());
        }
    }
}
fn count(list: &[Entry]) -> usize {
    list.iter().filter(|n| !n.read).count()
}
fn emit_count(app: &AppHandle, list: &[Entry]) {
    let _ = app.emit_to("main", "aura://unread-count", count(list));
}
#[tauri::command]
pub async fn unread_count(app: AppHandle) -> Result<usize, String> {
    let dir = app.state::<Arc<SharedRuntime>>().data_dir();
    tauri::async_runtime::spawn_blocking(move || {
        update(&dir, "list", "", None).map(|list| count(&list))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notifications(app: AppHandle, op: String, id: String) -> Result<Vec<Entry>, String> {
    let dir = app.state::<Arc<SharedRuntime>>().data_dir();
    tauri::async_runtime::spawn_blocking(move || {
        if op == "widget" {
            push("widget", &id, "");
            return Ok(vec![]);
        }
        let result = update(&dir, &op, &id, None)?;
        if op != "list" {
            emit_count(&app, &result);
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_is_encrypted_bounded_and_clear_only_removes_read() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let run = |op, id| update(&dir, op, id, None).unwrap();
        for i in 0..102 {
            update(
                &dir,
                "add",
                "",
                Some(Entry::new("task", &format!("提醒{i}"), "私密")),
            )
            .unwrap();
        }
        let list = run("list", "");
        assert_eq!(list.len(), 100);
        assert_eq!(list[0].title, "提醒101");
        assert!(!fs::read_to_string(dir.join(FILE)).unwrap().contains("私密"));
        run("read", &list[0].id);
        assert_eq!(run("clear", "").len(), 99);
        run("read", "");
        assert!(run("clear", "").is_empty());
        fs::remove_file(dir.join(FILE)).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
