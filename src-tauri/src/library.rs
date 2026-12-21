use super::*;

pub fn register_search(app: AppHandle) {
    std::thread::spawn(move || unsafe {
        use windows::Win32::UI::{
            Input::KeyboardAndMouse::{
                RegisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, VK_SPACE,
            },
            WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY},
        };
        if RegisterHotKey(
            None,
            1,
            MOD_ALT | MOD_CONTROL | MOD_NOREPEAT,
            VK_SPACE.0 as u32,
        )
        .is_err()
        {
            eprintln!("Aura search shortcut is unavailable");
            return;
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, WM_HOTKEY, WM_HOTKEY).0 > 0 {
            if msg.wParam.0 == 1 {
                emit_tray_action(&app, "open-search", None);
            }
        }
    });
}

#[tauri::command]
pub async fn cabinet_metadata(paths: Vec<String>) -> Result<Vec<(String, u64, u64)>, String> {
    use std::os::windows::fs::MetadataExt;
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .filter_map(|p| {
                let m = fs::metadata(&p).ok()?;
                Some((p, m.last_write_time() / 10_000, m.len()))
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SavedLayout {
    id: String,
    name: String,
    time: u64,
    data: AppStateData,
}

#[tauri::command]
pub async fn layout_library(
    rt: State<'_, Arc<SharedRuntime>>,
    save: Option<SavedLayout>,
    remove: Option<String>,
) -> Result<Vec<SavedLayout>, String> {
    let path = rt.data_dir().join("layouts.json");
    tauri::async_runtime::spawn_blocking(move || update_library(&path, save, remove))
        .await
        .map_err(|e| e.to_string())?
}

fn update_library(
    path: &Path,
    save: Option<SavedLayout>,
    remove: Option<String>,
) -> Result<Vec<SavedLayout>, String> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|e| e.to_string())?;
    let mut list: Vec<SavedLayout> = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e.to_string()),
    };
    if save.is_some() || remove.is_some() {
        if let Some(id) = remove {
            list.retain(|v| v.id != id);
        }
        if let Some(next) = save {
            list.retain(|v| v.id != next.id);
            list.insert(0, next);
        }
        atomic_write(
            &path,
            &serde_json::to_vec(&list).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(list)
}

#[tauri::command]
pub async fn start_menu_entries(app: AppHandle) -> Result<Vec<(String, String)>, String> {
    let roaming = app.path().config_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::os::windows::fs::MetadataExt;
        let mut output = Vec::new();
        let mut stack: Vec<_> = std::iter::once(roaming)
            .chain(std::env::var_os("ProgramData").map(PathBuf::from))
            .map(|p| p.join(r"Microsoft\Windows\Start Menu\Programs"))
            .collect();
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(dir) else {
                continue;
            };
            for e in entries.flatten() {
                let Ok(meta) = e.metadata() else { continue };
                if meta.file_attributes() & 0x406 != 0 {
                    continue;
                }
                let path = e.path();
                if meta.is_dir() {
                    stack.push(path);
                    continue;
                }
                if path
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("lnk"))
                {
                    output.push((
                        path.file_stem()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                        path.to_string_lossy().into_owned(),
                    ));
                }
            }
        }
        output
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshots_roundtrip_overwrite_delete_and_protect_invalid_files() {
        let path = std::env::temp_dir().join(format!("{}.json", Uuid::new_v4()));
        let store = |id: &str, time| {
            update_library(
                &path,
                Some(SavedLayout {
                    id: id.into(),
                    name: id.into(),
                    time,
                    data: AppStateData {
                        folders: vec![],
                        icons: vec![],
                        widgets: vec![DesktopWidget {
                            monitor: Some("screen2".into()),
                            id: "cab".into(),
                            kind: "file-cabinet".into(),
                            x: 0.,
                            y: 0.,
                            cols: 3,
                            rows: 3,
                            config: Some(
                                serde_json::json!({"mappedPath":"aura:desktop","sort":"size"}),
                            ),
                        }],
                        settings: AppSettings::default(),
                    },
                }),
                None,
            )
        };
        store("a", 1).unwrap();
        store("b", 2).unwrap();
        store("a", 3).unwrap();
        let list = update_library(&path, None, None).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].time, 3);
        assert_eq!(
            list[0].data.widgets[0].config.as_ref().unwrap()["sort"],
            "size"
        );
        assert_eq!(
            update_library(&path, None, Some("a".into())).unwrap()[0].id,
            "b"
        );
        fs::write(&path, b"broken").unwrap();
        assert!(store("a", 4).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken");
        fs::remove_file(path).unwrap();
    }
}

// Lightweight one-level inventory for search. No icon extraction, recursive walk or polling.
#[tauri::command]
pub(crate) async fn browse_files(
    app: AppHandle,
    path: String,
) -> Result<Vec<DirectoryItem>, String> {
    let mut roots = vec![match path.as_str() {
        "aura:downloads" => app.path().download_dir().map_err(|e| e.to_string())?,
        "aura:documents" => app.path().document_dir().map_err(|e| e.to_string())?,
        "aura:desktop" => app.path().desktop_dir().map_err(|e| e.to_string())?,
        _ => PathBuf::from(&path),
    }];
    if path == "aura:desktop" {
        if let Some(public) = std::env::var_os("PUBLIC") {
            let d = PathBuf::from(public).join("Desktop");
            if roots[0] != d {
                roots.push(d);
            }
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        use std::os::windows::fs::MetadataExt;
        let mut items = Vec::new();
        for (index, root) in roots.into_iter().enumerate() {
            let entries = match fs::read_dir(root) {
                Ok(v) => v,
                Err(_) if index > 0 => continue,
                Err(e) => return Err(e.to_string()),
            };
            for entry in entries.flatten() {
                let Ok(meta) = entry.metadata() else { continue };
                if meta.file_attributes() & 6 != 0 {
                    continue;
                }
                let path = entry.path();
                let kind = if meta.is_dir() {
                    "folder".to_owned()
                } else {
                    classify_extension(&path)
                };
                let target_path = path.to_string_lossy().into_owned();
                items.push(DirectoryItem {
                    modified: (meta.last_write_time() / 10000).saturating_sub(11644473600000),
                    size: meta.len(),
                    item: FolderItem {
                        id: String::new(),
                        target_path,
                        kind,
                        name: entry.file_name().to_string_lossy().into_owned(),
                        icon_url: String::new(),
                        pinned: false,
                        launch_count: 0,
                        last_launched_at: 0,
                    },
                });
            }
        }
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}
