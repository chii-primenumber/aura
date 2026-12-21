//! The CLI owns file I/O. Only an opaque request ID travels through the single-instance plugin.
use super::{atomic_write, FolderWidget};
use crate::storage::resolve_data_dir as get_data_dir;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

const HELP: &str = r#"AuraFolders.exe
  desktop list
  folder list
  folder create <name> [--size 2x2] [--at X Y]
  folder add <folder> <desktop-name-or-path> [...]
  folder remove <folder> <item>
  folder reorder <folder> <item> <position-1-based>
  folder move <folder> <X> <Y>
  folder resize <folder> <cols>x<rows>
  folder rename <folder> <new-name>
  layout export [file.json] [--force]
  layout import <file.json> [--dry-run]
Use an exact name or ID. Import replaces folders only. No target files are moved or deleted."#;

#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Request {
    Desktop,
    List,
    Export,
    Create {
        name: String,
        size: [u8; 2],
        at: Option<[i32; 2]>,
    },
    Add {
        folder: String,
        targets: Vec<String>,
    },
    Remove {
        folder: String,
        item: String,
    },
    Reorder {
        folder: String,
        item: String,
        position: usize,
    },
    Move {
        folder: String,
        at: [i32; 2],
    },
    Resize {
        folder: String,
        size: [u8; 2],
    },
    Rename {
        folder: String,
        name: String,
    },
    Import {
        folders: Vec<FolderWidget>,
        preview: bool,
    },
}

fn size(s: &str) -> Result<[u8; 2], String> {
    let (a, b) = s.split_once(['x', 'X', '×']).ok_or("尺寸格式应为 2x2")?;
    let n = |v: &str| {
        v.parse::<u8>()
            .ok()
            .filter(|i| (1..=12).contains(i))
            .ok_or("行列数须在 1 到 12 之间")
    };
    Ok([n(a)?, n(b)?])
}
fn coords(x: &str, y: &str) -> Result<[i32; 2], String> {
    Ok([
        x.parse().map_err(|_| "X 应为整数")?,
        y.parse().map_err(|_| "Y 应为整数")?,
    ])
}
fn layout(path: &str) -> Result<Vec<FolderWidget>, String> {
    #[derive(Deserialize)]
    struct Layout {
        version: u32,
        folders: Vec<FolderWidget>,
    }
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let data: Layout =
        serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
    if data.version != 1 {
        return Err("不支持的布局版本".into());
    }
    let mut ids = std::collections::HashSet::new();
    for f in &data.folders {
        if f.id.trim().is_empty()
            || !ids.insert(&f.id)
            || f.title.trim().is_empty()
            || !(1..=12).contains(&f.cols)
            || !(1..=12).contains(&f.rows)
        {
            return Err(format!("文件夹 ID、名称或尺寸无效：{}", f.title));
        }
        let mut items = std::collections::HashSet::new();
        let mut paths = std::collections::HashSet::new();
        for i in &f.items {
            if i.id.trim().is_empty()
                || !items.insert(&i.id)
                || i.name.trim().is_empty()
                || !std::path::Path::new(&i.target_path).is_absolute()
                || i.target_path.contains('\0')
                || !paths.insert(i.target_path.replace('/', "\\").to_lowercase())
                || !matches!(i.kind.as_str(), "app" | "file" | "folder" | "url")
            {
                return Err(format!("{} 内存在无效或重复项目：{}", f.title, i.name));
            }
        }
    }
    Ok(data.folders)
}

fn parse(args: &[String]) -> Result<Request, String> {
    use Request::*;
    let parts: Vec<_> = args.iter().map(String::as_str).collect();
    Ok(match parts.as_slice() {
        ["desktop", "list"] => Desktop,
        ["folder", "list"] => List,
        ["layout", "export"] | ["layout", "export", _] | ["layout", "export", _, "--force"] => {
            Export
        }
        ["layout", "import", file] | ["layout", "import", file, "--dry-run"] => Import {
            folders: layout(file)?,
            preview: parts.len() == 4,
        },
        ["folder", "create", name, rest @ ..] => {
            let mut at = None;
            let mut dims = [2, 2];
            let mut opts = rest;
            while !opts.is_empty() {
                match opts {
                    ["--size", s, tail @ ..] => {
                        dims = size(s)?;
                        opts = tail;
                    }
                    ["--at", x, y, tail @ ..] => {
                        at = Some(coords(x, y)?);
                        opts = tail;
                    }
                    _ => return Err(HELP.into()),
                }
            }
            Create {
                name: name.to_string(),
                size: dims,
                at,
            }
        }
        ["folder", "add", folder, targets @ ..] if !targets.is_empty() => {
            let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
            let targets = targets
                .iter()
                .map(|t| {
                    if t.contains(['\\', '/']) {
                        std::path::absolute(cwd.join(t))
                            .unwrap_or_else(|_| cwd.join(t))
                            .to_string_lossy()
                            .into_owned()
                    } else {
                        t.to_string()
                    }
                })
                .collect();
            Add {
                folder: folder.to_string(),
                targets,
            }
        }
        ["folder", "remove", folder, item] => Remove {
            folder: folder.to_string(),
            item: item.to_string(),
        },
        ["folder", "reorder", folder, item, n] => Reorder {
            folder: folder.to_string(),
            item: item.to_string(),
            position: n.parse().map_err(|_| "序号应为正整数")?,
        },
        ["folder", "move", folder, x, y] => Move {
            folder: folder.to_string(),
            at: coords(x, y)?,
        },
        ["folder", "resize", folder, s] => Resize {
            folder: folder.to_string(),
            size: size(s)?,
        },
        ["folder", "rename", folder, name] => Rename {
            folder: folder.to_string(),
            name: name.to_string(),
        },
        _ => return Err(HELP.into()),
    })
}

fn message(id: &str, suffix: &str) -> Result<PathBuf, String> {
    let key = Uuid::parse_str(id).map_err(|_| "无效请求 ID")?;
    Ok(get_data_dir().join("agent").join(format!("{key}.{suffix}")))
}

fn exchange(request: &Request) -> Result<Value, String> {
    let id = Uuid::new_v4().to_string();
    let input = message(&id, "request")?;
    let output = message(&id, "reply")?;
    fs::create_dir_all(input.parent().unwrap()).map_err(|e| e.to_string())?;
    atomic_write(
        &input,
        &serde_json::to_vec(request).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let result = (|| {
        let mut child = Command::new(std::env::current_exe().map_err(|e| e.to_string())?)
            .arg(format!("--agent-request={id}"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let start = Instant::now();
        loop {
            if let Ok(bytes) = fs::read(&output) {
                let reply: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                if let Some(e) = reply["error"].as_str() {
                    return Err(e.into());
                }
                return Ok(reply["result"].clone());
            }
            if start.elapsed() > Duration::from_secs(45) {
                return Err("等待超时，请用 folder list 确认状态后再重试".into());
            }
            if let Ok(Some(status)) = child.try_wait() {
                if !status.success() {
                    return Err(format!("启动失败：{status}"));
                }
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    })();
    let _ = fs::remove_file(input);
    let _ = fs::remove_file(output);
    result
}

fn run(args: &[String]) -> Result<Value, String> {
    let request = parse(args)?;
    if matches!(request, Request::Export) && args.len() > 2 {
        let path = std::path::absolute(&args[2]).map_err(|e| e.to_string())?;
        if path
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case("json"))
            || path.starts_with(get_data_dir())
        {
            return Err("请导出到应用数据目录之外的 .json 文件".into());
        }
        let data = exchange(&request)?;
        let bytes = serde_json::to_vec_pretty(&data).map_err(|e| e.to_string())?;
        if args.len() == 4 {
            atomic_write(&path, &bytes).map_err(|e| e.to_string())?;
        } else {
            fs::File::create_new(&path)
                .and_then(|mut f| f.write_all(&bytes))
                .map_err(|e| format!("导出失败，覆盖已有文件请加 --force：{e}"))?;
        }
        return Ok(json!({"path":path,"count":data["folders"].as_array().map(Vec::len)}));
    }
    exchange(&request)
}

pub fn cli() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.is_empty()
        || args[0].starts_with("--action=")
        || args[0].starts_with("--agent-request=")
    {
        return;
    }
    // Windows GUI processes have no console when double-clicked. Keep redirected stdout intact.
    #[link(name = "kernel32")]
    extern "system" {
        fn AttachConsole(pid: u32) -> i32;
        fn GetStdHandle(which: u32) -> isize;
        fn SetHandleInformation(handle: isize, mask: u32, flags: u32) -> i32;
    }
    unsafe {
        if matches!(GetStdHandle(-11i32 as u32), 0 | -1) {
            AttachConsole(u32::MAX);
        }
        // Inherited capture pipes must reach EOF when the CLI exits, even when
        // it starts a long-lived GUI instance. Stdio::null alone leaves copies.
        for index in [-10i32, -11, -12] {
            let handle = GetStdHandle(index as u32);
            if !matches!(handle, 0 | -1) {
                SetHandleInformation(handle, 1, 0);
            }
        }
    }
    if matches!(args[0].as_str(), "help" | "--help" | "-h") {
        println!("{HELP}");
        std::process::exit(0)
    }
    let (code, result) = match run(&args) {
        Ok(data) => (0, json!({"ok":true,"result":data})),
        Err(error) => (1, json!({"ok":false,"error":error})),
    };
    println!("{result}");
    std::process::exit(code)
}

pub struct Inbox(Mutex<Option<Vec<String>>>);
// None means the renderer is listening. Queue cold-start requests until then.
impl Inbox {
    pub fn new() -> Self {
        Self(Mutex::new(Some(Vec::new())))
    }
}
pub fn notify(app: &AppHandle, args: &[String]) {
    use tauri::Manager;
    let Some(id) = args.get(1).and_then(|s| s.strip_prefix("--agent-request=")) else {
        return;
    };
    if !message(id, "request").is_ok_and(|p| p.is_file()) {
        return;
    }
    let inbox = app.state::<Inbox>();
    let mut pending = inbox.0.lock().unwrap();
    if let Some(queue) = pending.as_mut() {
        queue.push(id.to_string());
    } else {
        drop(pending);
        let _ = app.emit("aura://agent", id);
    }
}

#[tauri::command]
pub fn agent_ready(inbox: State<'_, Inbox>) -> Vec<String> {
    inbox.0.lock().unwrap().take().unwrap_or_default()
}

#[tauri::command]
pub fn agent_read(id: String) -> Result<Request, String> {
    let path = message(&id, "request")?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn agent_reply(id: String, result: Value, error: Option<String>) -> Result<(), String> {
    if !message(&id, "request")?.is_file() {
        return Err("请求已过期".into());
    }
    let bytes =
        serde_json::to_vec(&json!({"result":result,"error":error})).map_err(|e| e.to_string())?;
    atomic_write(&message(&id, "reply")?, &bytes).map_err(|e| e.to_string())
}
