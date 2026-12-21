use flate2::write::DeflateEncoder;
use flate2::Compression;
use serde::Serialize;
use std::env;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

const MAGIC: &[u8; 8] = b"AURAPKG1";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PayloadFileEntry {
    name: String,
    raw_size: u64,
    compressed_size: u64,
    offset: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PayloadManifest {
    version: String,
    files: Vec<PayloadFileEntry>,
}

fn copy_icon(manifest_dir: &Path, repo_root: &Path) {
    let src_icon = repo_root.join("src-tauri").join("icons").join("icon.ico");
    let dst_dir = manifest_dir.join("icons");
    let dst_icon = dst_dir.join("icon.ico");
    println!("cargo:rerun-if-changed={}", src_icon.display());
    println!("cargo:rerun-if-changed=icons/icon.ico");
    if src_icon.is_file() {
        let _ = fs::create_dir_all(&dst_dir);
        let needs_copy = match (fs::read(&src_icon), fs::read(&dst_icon)) {
            (Ok(a), Ok(b)) => a != b,
            (Ok(_), Err(_)) => true,
            _ => false,
        };
        if needs_copy {
            fs::copy(&src_icon, &dst_icon).expect("failed to copy Aura icon.ico for installer");
        }
    }
}

fn resolve_aura_exe(repo_root: &Path) -> PathBuf {
    let root_exe = repo_root.join("Aura.exe");
    if root_exe.is_file() {
        return root_exe;
    }
    let release_exe = repo_root
        .join("src-tauri")
        .join("target")
        .join("release")
        .join("aura-folders.exe");
    if release_exe.is_file() {
        return release_exe;
    }
    panic!(
        "Cannot find Aura.exe at {} or {}",
        root_exe.display(),
        release_exe.display()
    );
}

fn pack_payload(repo_root: &Path, out_dir: &Path) {
    let version = env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "1.0.0-a".into());

    let mut inputs: Vec<(String, PathBuf)> = Vec::new();
    let aura_exe = resolve_aura_exe(repo_root);
    inputs.push(("Aura.exe".into(), aura_exe));

    for companion in [
        "AuraFoldersMenu.dll",
        "AuraFoldersMenu.msix",
        "AuraFoldersMenu.cer",
    ] {
        let p = repo_root.join(companion);
        if p.is_file() {
            inputs.push((companion.into(), p));
        }
    }

    let mut entries = Vec::with_capacity(inputs.len());
    let mut compressed_chunks: Vec<Vec<u8>> = Vec::with_capacity(inputs.len());
    let mut offset: u64 = 0;

    for (name, path) in &inputs {
        println!("cargo:rerun-if-changed={}", path.display());
        let raw = fs::read(path)
            .unwrap_or_else(|e| panic!("failed to read payload file {}: {e}", path.display()));
        let raw_size = raw.len() as u64;

        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::new(6));
        encoder
            .write_all(&raw)
            .expect("failed to compress payload chunk");
        let compressed = encoder.finish().expect("failed to finish deflate chunk");
        let compressed_size = compressed.len() as u64;

        entries.push(PayloadFileEntry {
            name: name.clone(),
            raw_size,
            compressed_size,
            offset,
        });
        offset += compressed_size;
        compressed_chunks.push(compressed);
    }

    let manifest = PayloadManifest {
        version,
        files: entries,
    };
    let manifest_bytes =
        serde_json::to_vec(&manifest).expect("failed to serialize payload manifest");
    let manifest_len = u32::try_from(manifest_bytes.len()).expect("manifest too large");

    let out_path = out_dir.join("aura_payload.bin");
    let file = File::create(&out_path).expect("failed to create aura_payload.bin");
    let mut writer = BufWriter::new(file);
    writer.write_all(MAGIC).unwrap();
    writer.write_all(&manifest_len.to_le_bytes()).unwrap();
    writer.write_all(&manifest_bytes).unwrap();
    for chunk in compressed_chunks {
        writer.write_all(&chunk).unwrap();
    }
    writer.flush().unwrap();
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo_root = manifest_dir
        .parent()
        .and_then(|p| p.parent())
        .expect("installer/src-tauri should be nested under repo root")
        .to_path_buf();
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());

    println!(
        "cargo:rerun-if-changed={}",
        repo_root.join("dist-installer").display()
    );
    copy_icon(&manifest_dir, &repo_root);
    pack_payload(&repo_root, &out_dir);

    tauri_build::build();
}
