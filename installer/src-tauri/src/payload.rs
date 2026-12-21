use flate2::read::DeflateDecoder;
use serde::Deserialize;
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::Path;
use std::thread;
use std::time::Duration;

const MAGIC: &[u8; 8] = b"AURAPKG1";
static EMBEDDED_PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/aura_payload.bin"));

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayloadFileEntry {
    pub name: String,
    pub raw_size: u64,
    pub compressed_size: u64,
    pub offset: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayloadManifest {
    pub version: String,
    pub files: Vec<PayloadFileEntry>,
}

pub struct PayloadArchive {
    pub manifest: PayloadManifest,
    data_start: usize,
}

fn files_identical(a: &Path, b: &Path) -> bool {
    let (Ok(ma), Ok(mb)) = (fs::metadata(a), fs::metadata(b)) else {
        return false;
    };
    if ma.len() != mb.len() {
        return false;
    }
    let (Ok(fa), Ok(fb)) = (File::open(a), File::open(b)) else {
        return false;
    };
    let mut ra = BufReader::new(fa);
    let mut rb = BufReader::new(fb);
    let mut ba = [0u8; 64 * 1024];
    let mut bb = [0u8; 64 * 1024];
    loop {
        let Ok(na) = ra.read(&mut ba) else {
            return false;
        };
        let Ok(nb) = rb.read(&mut bb) else {
            return false;
        };
        if na != nb || ba[..na] != bb[..nb] {
            return false;
        }
        if na == 0 {
            return true;
        }
    }
}

/// Safely replace `final_path` with `tmp_path` even during overwrite installs where
/// Explorer or a just-stopped process briefly holds handles on the previous file.
pub fn replace_file_safely(tmp_path: &Path, final_path: &Path) -> Result<(), String> {
    if final_path.is_file() && files_identical(tmp_path, final_path) {
        let _ = fs::remove_file(tmp_path);
        return Ok(());
    }

    let mut last_err = None;
    for attempt in 0..5 {
        if final_path.exists() {
            let _ = fs::remove_file(final_path);
        }
        match fs::rename(tmp_path, final_path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt < 4 {
                    thread::sleep(Duration::from_millis(160));
                }
            }
        }
    }

    // Windows NTFS allows renaming an in-use DLL/EXE in the same directory even when
    // deleting it fails (e.g. AuraFoldersMenu.dll loaded by explorer.exe).
    if final_path.exists() {
        let old_name = format!(
            "{}.old",
            final_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("aura_file")
        );
        let old_path = final_path.with_file_name(old_name);
        let _ = fs::remove_file(&old_path);
        if fs::rename(final_path, &old_path).is_ok() {
            match fs::rename(tmp_path, final_path) {
                Ok(()) => {
                    #[cfg(windows)]
                    crate::win_ops::schedule_delete_on_reboot(&old_path);
                    return Ok(());
                }
                Err(e) => {
                    // Roll back so the existing install stays intact.
                    let _ = fs::rename(&old_path, final_path);
                    last_err = Some(e);
                }
            }
        }
    }

    let _ = fs::remove_file(tmp_path);
    Err(format!(
        "无法替换文件 {}（请先关闭占用程序）: {}",
        final_path.display(),
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "未知错误".into())
    ))
}

fn sweep_stale_artifacts(target_dir: &Path) {
    let Ok(rd) = fs::read_dir(target_dir) else {
        return;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            if ext.eq_ignore_ascii_case("old") || ext.eq_ignore_ascii_case("tmp") {
                let _ = fs::remove_file(&p);
            }
        }
    }
}

impl PayloadArchive {
    pub fn open() -> Result<Self, String> {
        let buf = EMBEDDED_PAYLOAD;
        if buf.len() < 12 || &buf[0..8] != MAGIC {
            return Err("安装包数据损坏：文件头校验失败".into());
        }
        let manifest_len = u32::from_le_bytes([buf[8], buf[9], buf[10], buf[11]]) as usize;
        let data_start = 12usize
            .checked_add(manifest_len)
            .ok_or_else(|| "安装包元数据偏移溢出".to_string())?;
        if data_start > buf.len() {
            return Err("安装包数据不完整".into());
        }
        let manifest: PayloadManifest = serde_json::from_slice(&buf[12..data_start])
            .map_err(|e| format!("解析安装包清单失败: {e}"))?;
        Ok(Self {
            manifest,
            data_start,
        })
    }

    pub fn total_raw_bytes(&self) -> u64 {
        self.manifest.files.iter().map(|f| f.raw_size).sum()
    }

    pub fn extract_all<F>(&self, target_dir: &Path, mut on_progress: F) -> Result<(), String>
    where
        F: FnMut(&str, u64, u64),
    {
        fs::create_dir_all(target_dir)
            .map_err(|e| format!("无法创建安装目录 {}: {e}", target_dir.display()))?;
        sweep_stale_artifacts(target_dir);

        let total = self.total_raw_bytes().max(1);
        let mut written_total: u64 = 0;

        for entry in &self.manifest.files {
            let start = self
                .data_start
                .checked_add(entry.offset as usize)
                .ok_or_else(|| format!("文件 {} 偏移越界", entry.name))?;
            let end = start
                .checked_add(entry.compressed_size as usize)
                .ok_or_else(|| format!("文件 {} 长度越界", entry.name))?;
            if end > EMBEDDED_PAYLOAD.len() {
                return Err(format!("安装包中文件 {} 数据截断", entry.name));
            }

            let compressed = &EMBEDDED_PAYLOAD[start..end];
            let mut decoder = DeflateDecoder::new(compressed);

            let final_path = target_dir.join(&entry.name);
            let tmp_path = target_dir.join(format!("{}.tmp", entry.name));
            let mut out = File::create(&tmp_path)
                .map_err(|e| format!("无法写入文件 {}: {e}", final_path.display()))?;

            let mut buf = [0u8; 64 * 1024];
            let mut file_written: u64 = 0;
            let mut last_report: u64 = 0;

            loop {
                let n = decoder
                    .read(&mut buf)
                    .map_err(|e| format!("解压 {} 失败: {e}", entry.name))?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])
                    .map_err(|e| format!("写入 {} 失败: {e}", entry.name))?;
                file_written += n as u64;
                written_total += n as u64;
                if written_total - last_report >= 256 * 1024 {
                    last_report = written_total;
                    on_progress(&entry.name, written_total.min(total), total);
                }
            }

            out.flush()
                .map_err(|e| format!("刷新 {} 失败: {e}", entry.name))?;
            drop(out);

            if file_written != entry.raw_size {
                let _ = fs::remove_file(&tmp_path);
                return Err(format!(
                    "文件 {} 大小校验失败（预期 {}，实际 {}）",
                    entry.name, entry.raw_size, file_written
                ));
            }

            replace_file_safely(&tmp_path, &final_path)?;

            on_progress(&entry.name, written_total.min(total), total);
        }

        Ok(())
    }
}
