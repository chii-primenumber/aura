use std::{env, fs, path::PathBuf};

fn extract_json_string(src: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let start = src.find(&needle)? + needle.len();
    let rest = src[start..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let mut chars = rest.chars();
    if chars.next()? != '"' {
        return None;
    }
    let mut out = String::new();
    let mut escaped = false;
    for ch in chars {
        if escaped {
            match ch {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                other => out.push(other),
            }
            escaped = false;
        } else if ch == '\\' {
            escaped = true;
        } else if ch == '"' {
            return Some(out);
        } else {
            out.push(ch);
        }
    }
    None
}

fn load_builtin_google_oauth() -> Option<(String, String)> {
    if let (Ok(id), Ok(secret)) = (
        env::var("AURA_GOOGLE_CLIENT_ID"),
        env::var("AURA_GOOGLE_CLIENT_SECRET"),
    ) {
        let id = id.trim().to_string();
        let secret = secret.trim().to_string();
        if id.ends_with(".apps.googleusercontent.com") && !secret.is_empty() {
            return Some((id, secret));
        }
    }
    let local_json = PathBuf::from("..").join("google-oauth.local.json");
    if let Ok(raw) = fs::read_to_string(&local_json) {
        let id = extract_json_string(&raw, "client_id")?;
        let secret = extract_json_string(&raw, "client_secret")?;
        if id.ends_with(".apps.googleusercontent.com") && !secret.is_empty() {
            return Some((id, secret));
        }
    }
    None
}

fn xor_mask(bytes: &[u8], salt: u8) -> Vec<u8> {
    const KEY: [u8; 8] = [0x5A, 0x3C, 0xA7, 0x19, 0xE2, 0x6D, 0x41, 0x8B];
    bytes
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ KEY[i % KEY.len()] ^ salt.wrapping_add((i as u8).wrapping_mul(17)))
        .collect()
}

fn emit_google_builtin() {
    println!("cargo:rerun-if-env-changed=AURA_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=AURA_GOOGLE_CLIENT_SECRET");
    println!("cargo:rerun-if-changed=../google-oauth.local.json");

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let target = out_dir.join("google_builtin.rs");
    let code = if let Some((id, secret)) = load_builtin_google_oauth() {
        let id_masked = xor_mask(id.as_bytes(), 0x31);
        let secret_masked = xor_mask(secret.as_bytes(), 0x79);
        format!(
            "fn unmask(data: &[u8], salt: u8) -> String {{\n\
             \tconst KEY: [u8; 8] = [0x5A, 0x3C, 0xA7, 0x19, 0xE2, 0x6D, 0x41, 0x8B];\n\
             \tlet bytes: Vec<u8> = data.iter().enumerate()\n\
             \t\t.map(|(i, b)| b ^ KEY[i % KEY.len()] ^ salt.wrapping_add((i as u8).wrapping_mul(17)))\n\
             \t\t.collect();\n\
             \tString::from_utf8(bytes).unwrap_or_default()\n\
             }}\n\
             pub fn builtin_client() -> Option<(String, String)> {{\n\
             \tconst ID: &[u8] = &{id_masked:?};\n\
             \tconst SECRET: &[u8] = &{secret_masked:?};\n\
             \tSome((unmask(ID, 0x31), unmask(SECRET, 0x79)))\n\
             }}\n"
        )
    } else {
        "pub fn builtin_client() -> Option<(String, String)> { None }\n".to_string()
    };
    fs::write(target, code).expect("failed to write google_builtin.rs");
}

fn main() {
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=../dist");
    emit_google_builtin();
    tauri_build::build()
}
