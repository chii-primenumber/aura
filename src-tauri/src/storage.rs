use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

const BOOTSTRAP_FILE: &str = "storage.json";
const KNOWN_TOP_FILES: &[&str] = &[
    "state.json",
    "state.bak",
    "layouts.json",
    "notifications.bin",
    "planner.json",
    "planner.bak",
    "google-sync.bin",
    "mail_accounts.json",
    "mcp_config.json",
];
const KNOWN_DETECT_FILES: &[&str] = &[
    "state.json",
    "planner.json",
    "mail_accounts.json",
    "mcp_config.json",
];
const KNOWN_SUBDIRS: &[&str] = &["icons", "extensions"];

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct BootstrapConfig {
    #[serde(default)]
    data_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirInfo {
    pub current_dir: String,
    pub default_dir: String,
    pub is_custom: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirInspection {
    pub path: String,
    pub writable: bool,
    pub has_existing_data: bool,
    pub existing_files: Vec<String>,
}

pub fn appdata_base_dir() -> PathBuf {
    std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

pub fn default_data_dir() -> PathBuf {
    let base = appdata_base_dir();
    let aura = base.join("Aura");
    let prev_akane = base.join("Akane");
    let legacy = base.join("AuraFolders");
    if !aura.join("state.json").exists() {
        let src = if prev_akane.join("state.json").exists() {
            Some(prev_akane)
        } else if legacy.join("state.json").exists() {
            Some(legacy)
        } else {
            None
        };
        if let Some(src_dir) = src {
            let _ = fs::create_dir_all(aura.join("icons"));
            let _ = fs::copy(src_dir.join("state.json"), aura.join("state.json"));
            if src_dir.join("state.bak").exists() {
                let _ = fs::copy(src_dir.join("state.bak"), aura.join("state.bak"));
            }
            if let Ok(entries) = fs::read_dir(src_dir.join("icons")) {
                for entry in entries.flatten() {
                    if entry.path().is_file() {
                        let _ = fs::copy(entry.path(), aura.join("icons").join(entry.file_name()));
                    }
                }
            }
        }
    }
    aura
}

fn bootstrap_file_path() -> PathBuf {
    appdata_base_dir().join("Aura").join(BOOTSTRAP_FILE)
}

pub fn normalize_dir_key(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = resolved.to_string_lossy().to_string();
    let stripped = s.strip_prefix(r"\\?\").unwrap_or(&s);
    stripped.trim_end_matches(['\\', '/']).to_lowercase()
}

pub fn paths_equal(a: &Path, b: &Path) -> bool {
    normalize_dir_key(a) == normalize_dir_key(b)
}

pub fn load_bootstrap_dir(bootstrap_path: &Path) -> Option<PathBuf> {
    let bytes = fs::read(bootstrap_path).ok()?;
    let cfg: BootstrapConfig = serde_json::from_slice(&bytes).ok()?;
    let raw = cfg.data_dir?.trim().to_string();
    if raw.is_empty() {
        return None;
    }
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return None;
    }
    Some(path)
}

pub fn save_bootstrap_data_dir(custom_dir: Option<&Path>) -> Result<(), String> {
    save_bootstrap_to(&bootstrap_file_path(), custom_dir)
}

pub fn save_bootstrap_to(bootstrap_path: &Path, custom_dir: Option<&Path>) -> Result<(), String> {
    if let Some(parent) = bootstrap_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建配置目录: {e}"))?;
    }
    let cfg = BootstrapConfig {
        data_dir: custom_dir.map(|p| p.to_string_lossy().into_owned()),
    };
    let json = serde_json::to_vec_pretty(&cfg).map_err(|e| e.to_string())?;
    atomic_write(bootstrap_path, &json).map_err(|e| format!("无法写入存储配置: {e}"))
}

pub fn resolve_data_dir() -> PathBuf {
    if let Ok(env_dir) = std::env::var("AURA_DATA_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_absolute() && fs::create_dir_all(&p).is_ok() {
                return p;
            }
        }
    }
    let default_dir = default_data_dir();
    if let Some(custom) = load_bootstrap_dir(&bootstrap_file_path()) {
        if fs::create_dir_all(&custom).is_ok() && is_dir_writable(&custom) {
            return custom;
        }
    }
    let _ = fs::create_dir_all(&default_dir);
    default_dir
}

pub fn data_dir_info(current: &Path) -> DataDirInfo {
    let default_dir = default_data_dir();
    let is_custom = !paths_equal(current, &default_dir);
    DataDirInfo {
        current_dir: current.to_string_lossy().into_owned(),
        default_dir: default_dir.to_string_lossy().into_owned(),
        is_custom,
    }
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut file = fs::File::create_new(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

pub fn write_json_with_backup<T: Serialize>(path: &Path, data: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?;
    if let Ok(old) = fs::read(path) {
        if old == json {
            return Ok(());
        }
        if serde_json::from_slice::<serde_json::Value>(&old).is_ok() {
            atomic_write(&path.with_extension("bak"), &old).map_err(|e| e.to_string())?;
        }
    }
    atomic_write(path, &json).map_err(|e| e.to_string())
}

pub fn is_dir_writable(path: &Path) -> bool {
    if fs::create_dir_all(path).is_err() {
        return false;
    }
    let probe = path.join(format!(".aura-write-test-{}", Uuid::new_v4()));
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub fn inspect_dir(path: &Path) -> DataDirInspection {
    let writable = is_dir_writable(path);
    let mut existing_files = Vec::new();
    for name in KNOWN_DETECT_FILES {
        if path.join(name).is_file() {
            existing_files.push((*name).to_string());
        }
    }
    DataDirInspection {
        path: path.to_string_lossy().into_owned(),
        writable,
        has_existing_data: !existing_files.is_empty(),
        existing_files,
    }
}

pub fn migrate_data_files(from: &Path, to: &Path) -> Result<(), String> {
    if paths_equal(from, to) {
        return Ok(());
    }
    if !is_dir_writable(to) {
        return Err("目标目录不可写，请选择其他位置".into());
    }
    for name in KNOWN_TOP_FILES {
        let src = from.join(name);
        if src.is_file() {
            let dst = to.join(name);
            let bytes = fs::read(&src).map_err(|e| format!("读取 {name} 失败: {e}"))?;
            atomic_write(&dst, &bytes).map_err(|e| format!("写入 {name} 失败: {e}"))?;
        }
    }
    for sub in KNOWN_SUBDIRS {
        let src_sub = from.join(sub);
        if !src_sub.is_dir() {
            continue;
        }
        let dst_sub = to.join(sub);
        fs::create_dir_all(&dst_sub).map_err(|e| format!("创建 {sub} 目录失败: {e}"))?;
        copy_dir_recursive(&src_sub, &dst_sub, to);
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path, skip_root: &Path) {
    let skip_canon = fs::canonicalize(skip_root).ok();
    if let Ok(entries) = fs::read_dir(src) {
        for entry in entries.flatten() {
            let p = entry.path();
            let Some(fname) = p.file_name() else {
                continue;
            };
            let target = dst.join(fname);
            if p.is_dir() {
                if let (Some(sk), Ok(cur)) = (&skip_canon, fs::canonicalize(&p)) {
                    if cur == *sk {
                        continue;
                    }
                }
                if fs::create_dir_all(&target).is_ok() {
                    copy_dir_recursive(&p, &target, skip_root);
                }
            } else if p.is_file() && !paths_equal(&p, &target) {
                let _ = fs::copy(&p, &target);
            }
        }
    }
}

#[cfg(windows)]
pub(crate) fn dpapi_protect(plain: &str, desc: &str) -> Result<String, String> {
    use winole::{
        core::{HSTRING, PCWSTR},
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::Cryptography::{
                CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
            },
        },
    };
    let bytes = plain.as_bytes();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let desc_w = HSTRING::from(desc);
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &in_blob,
            PCWSTR(desc_w.as_ptr()),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("DPAPI 加密失败: {e}"))?;
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let encoded = hex::encode(slice);
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as _)));
        Ok(encoded)
    }
}

#[cfg(windows)]
pub(crate) fn dpapi_unprotect(cipher_hex: &str) -> Result<String, String> {
    use winole::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{
            CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let cipher = hex::decode(cipher_hex).map_err(|e| format!("密文格式损坏: {e}"))?;
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("DPAPI 解密失败: {e}"))?;
        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let plain = String::from_utf8(slice.to_vec()).map_err(|e| format!("编码错误: {e}"))?;
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as _)));
        Ok(plain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("aura-storage-{label}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn bootstrap_roundtrip_and_clear() {
        let root = temp_dir("bootstrap");
        let cfg = root.join(BOOTSTRAP_FILE);
        let target = root.join("custom");
        assert!(load_bootstrap_dir(&cfg).is_none());
        save_bootstrap_to(&cfg, Some(&target)).unwrap();
        assert_eq!(load_bootstrap_dir(&cfg), Some(target));
        save_bootstrap_to(&cfg, None).unwrap();
        assert!(load_bootstrap_dir(&cfg).is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn inspect_and_migrate_data_files_safely() {
        let root = temp_dir("migrate");
        let from = root.join("from");
        let to = root.join("from").join("nested-child");
        fs::create_dir_all(from.join("icons")).unwrap();
        fs::create_dir_all(from.join("extensions").join("widgets").join("demo")).unwrap();
        fs::write(from.join("state.json"), br#"{"ok":1}"#).unwrap();
        fs::write(from.join("planner.json"), br#"{"tasks":[]}"#).unwrap();
        fs::write(from.join("icons").join("a.png"), b"png").unwrap();
        fs::write(
            from.join("extensions")
                .join("widgets")
                .join("demo")
                .join("widget.json"),
            br#"{"id":"demo"}"#,
        )
        .unwrap();

        let before = inspect_dir(&from);
        assert!(before.writable);
        assert!(before.has_existing_data);
        assert!(before.existing_files.contains(&"planner.json".to_string()));

        // Nested child target must not cause recursive copy loops.
        migrate_data_files(&from, &to).unwrap();
        assert!(to.join("state.json").is_file());
        assert!(to.join("planner.json").is_file());
        assert_eq!(fs::read(to.join("icons").join("a.png")).unwrap(), b"png");
        assert!(to
            .join("extensions")
            .join("widgets")
            .join("demo")
            .join("widget.json")
            .is_file());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_json_with_backup_creates_bak() {
        let root = temp_dir("backup");
        let path = root.join("sample.json");
        write_json_with_backup(&path, &serde_json::json!({"v": 1})).unwrap();
        write_json_with_backup(&path, &serde_json::json!({"v": 2})).unwrap();
        let cur: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let bak: serde_json::Value =
            serde_json::from_slice(&fs::read(path.with_extension("bak")).unwrap()).unwrap();
        assert_eq!(cur["v"], 2);
        assert_eq!(bak["v"], 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_protect_unprotect_roundtrip() {
        let secret = "aura_mcp_test_token_123456";
        let enc = dpapi_protect(secret, "AuraMcp").unwrap();
        assert!(!enc.is_empty() && !enc.contains(secret));
        let dec = dpapi_unprotect(&enc).unwrap();
        assert_eq!(dec, secret);
    }
}
